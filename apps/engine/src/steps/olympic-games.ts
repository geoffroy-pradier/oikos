import { gamesConcludedSchema, type GamesConcluded } from '@oikos/contracts';
import {
  olympiadGameDays,
  olympiadsToConclude,
  rankGamesEvent,
  type SystemAccountKey,
} from '@oikos/sim';
import { sql } from 'kysely';
import type { CloseStep } from '../close';
import { lockUpkeepSinks } from './site-upkeep';

/** Robinet des récompenses des Jeux (docs/specs/05-economie.md, 5.5 ; #748). */
const FAUCET: SystemAccountKey = 'faucet_games_rewards';

type Score = {
  event: string;
  house_id: string | null;
  city_id: string | null;
  score: string;
  seniority: number;
  npc: boolean;
  excluded: boolean;
};

/**
 * Jeux de l'Olympiade (docs/specs/06-cites-politique-communaute.md, 6.6 ; #748) : la première clôture jouée d'une
 * Olympiade conclut celle qui s'achève (et chacune de celles qu'une longue interruption a laissées sans clôture,
 * `olympiadsToConclude`). Chaque épreuve ouverte classe ses concurrents sur les scores de l'Olympiade
 * (`game.games_scores`, lus avec l'horloge en vigueur comme les comptes, 4.1) par `rankGamesEvent` : ni maison PNJ, ni
 * maison exclue, ni score nul. Chaque rang est écrit au palmarès, avec son titre, et sa récompense non nulle payée par
 * le robinet en une écriture `games.reward` vers la trésorerie de la maison ou le trésor de la cité. Un événement
 * `GamesConcluded` par Olympiade conclue, même sans rang ; une Olympiade qui a le sien ne l'est pas une seconde fois.
 * Verrous, seulement s'il y a une récompense à payer, dans l'ordre de l'entretien qui suit : l'agora du monde, les
 * puits de l'entretien, le robinet, puis les comptes payés, par identifiant. Une exclusion validée entre la lecture des
 * scores et l'écriture fait refuser le rang par la base : la clôture échoue et sera rejouée, sur l'exclusion lue.
 */
export const olympicGames: CloseStep = {
  name: 'olympicGames',
  async run({ trx, worldId, gameDay, config, at }) {
    const rules = config.games;
    if (!rules || rules.events.length === 0) return { olympiads: [] };
    const previous = await trx
      .selectFrom('game.daily_closes')
      .select(sql<number | null>`max(game_day)`.as('game_day'))
      .where('world_id', '=', worldId)
      .where('game_day', '<', gameDay)
      .executeTakeFirst();
    const olympiads = olympiadsToConclude(previous?.game_day ?? null, gameDay, rules.olympiadDays);
    if (olympiads.length === 0) return { olympiads: [] };
    // Une Olympiade conclue a son événement, un seul par monde et par Olympiade (index unique de la base), même sans
    // aucun rang : rejouée, l'étape n'y revient pas, pas même pour une épreuve restée sans concurrent.
    const done = new Set(
      (
        await sql<{
          olympiad: string;
        }>`select payload ->> 'olympiad' as olympiad from game.domain_events
          where type = 'GamesConcluded' and payload ->> 'worldId' = ${worldId}
            and payload ->> 'olympiad' = any(${olympiads.map(String)}::text[])`.execute(trx)
      ).rows.map((row) => Number(row.olympiad)),
    );

    // Classements d'abord, sans verrou : les scores ne lisent que des Olympiades finies.
    const concluded = [];
    for (const olympiad of olympiads) {
      if (done.has(olympiad)) continue;
      const { first, last } = olympiadGameDays(olympiad, rules.olympiadDays);
      const { rows: scores } =
        await sql<Score>`select event, house_id, city_id, score::text as score, seniority, npc,
          excluded from game.games_scores(${worldId}::uuid, ${first}::integer, ${last}::integer)`.execute(
          trx,
        );
      const places = rules.events.flatMap((event) =>
        rankGamesEvent(
          scores
            .filter((row) => row.event === event.id)
            .map((row) => ({
              id: row.house_id ?? row.city_id ?? '',
              houseId: row.house_id,
              cityId: row.city_id,
              score: BigInt(row.score),
              seniority: row.seniority,
              npc: row.npc,
              excluded: row.excluded,
            })),
          event.ranks,
        ).map((place) => ({ ...place, event: event.id })),
      );
      concluded.push({ olympiad, first, last, places });
    }

    const paid = concluded
      .flatMap(({ places }) => places)
      .filter((place) => place.rewardOboles > 0);
    const payees = new Map<string, string>();
    let faucet: string | null = null;
    if (paid.length > 0) {
      await sql`select pg_advisory_xact_lock(hashtextextended(${`market:${worldId}`}, 0))`.execute(
        trx,
      );
      await lockUpkeepSinks(trx, worldId);
      faucet = (
        await trx
          .selectFrom('game.accounts')
          .select('id')
          .where('world_id', '=', worldId)
          .where('system_key', '=', FAUCET)
          .forUpdate()
          .executeTakeFirstOrThrow(() => new Error(`World ${worldId} has no ${FAUCET} account`))
      ).id;
      const { rows } = await sql<{
        id: string;
        holder: string;
      }>`select a.id, coalesce(a.house_id, a.city_id) as holder
        from game.accounts a
        where a.world_id = ${worldId}
          and ((a.kind = 'house' and a.house_id = any(${paid.flatMap((place) => place.houseId ?? [])}::uuid[]))
            or (a.kind = 'treasury' and not a.npc_purse and a.bank_id is null and a.league_id is null
                and a.city_id = any(${paid.flatMap((place) => place.cityId ?? [])}::uuid[])))
        order by a.id
        for update`.execute(trx);
      for (const row of rows) payees.set(row.holder, row.id);
    }

    const summary = [];
    for (const { olympiad, first, last, places } of concluded) {
      const results: GamesConcluded['payload']['results'] = [];
      for (const place of places) {
        at?.(`${place.event} rank ${place.rank} of olympiad ${olympiad}`);
        let entryId: string | null = null;
        if (place.rewardOboles > 0) {
          const payee = payees.get(place.id);
          if (!payee || !faucet) throw new Error(`No account to reward ${place.id}`);
          const entry = await trx
            .insertInto('game.ledger_entries')
            .values({
              world_id: worldId,
              kind: 'games.reward',
              meta: JSON.stringify({ olympiad, event: place.event, rank: place.rank }),
            })
            .returning('id')
            .executeTakeFirstOrThrow();
          entryId = entry.id;
          await trx
            .insertInto('game.ledger_lines')
            .values([
              { entry_id: entryId, account_id: payee, amount: place.rewardOboles },
              { entry_id: entryId, account_id: faucet, amount: -place.rewardOboles },
            ])
            .execute();
        }
        const result = await trx
          .insertInto('game.games_results')
          .values({
            world_id: worldId,
            olympiad,
            first_day: first,
            last_day: last,
            concluded_day: gameDay,
            event: place.event,
            rank: place.rank,
            house_id: place.houseId,
            city_id: place.cityId,
            score: place.score.toString(),
            reward: String(place.rewardOboles),
            ledger_entry_id: entryId,
          })
          .returning('id')
          .executeTakeFirstOrThrow();
        if (place.title !== null)
          await trx
            .insertInto('game.titles')
            .values({ world_id: worldId, result_id: result.id, title: place.title })
            .execute();
        results.push({
          resultId: result.id,
          event: place.event,
          rank: place.rank,
          houseId: place.houseId,
          cityId: place.cityId,
          reward: place.rewardOboles,
          title: place.title,
        });
      }
      const event = gamesConcludedSchema.parse({
        type: 'GamesConcluded',
        payload: { worldId, olympiad, firstDay: first, lastDay: last, results },
      });
      await trx
        .insertInto('game.domain_events')
        .values({ command_id: null, type: event.type, payload: JSON.stringify(event.payload) })
        .execute();
      summary.push({
        olympiad,
        ranks: results.length,
        oboles: results.reduce((sum, row) => sum + row.reward, 0),
      });
    }
    return { olympiads: summary };
  },
};
