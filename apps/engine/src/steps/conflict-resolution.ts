import { conflictResolvedSchema } from '@oikos/contracts';
import { recordHonorChange, type Db } from '@oikos/db';
import { conflictScores, conflictTribute, conflictWinner, honorChange } from '@oikos/sim';
import { sql } from 'kysely';
import type { CloseContext, CloseStep } from '../close';

const lock = (trx: Db, key: string) =>
  sql`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`.execute(trx);

/**
 * Maisons dont la Timè changera si la clôture résout un conflit (6.5, #742) : celles qui ont contribué à un conflit en
 * cours du monde dont le dernier jour est atteint, ou qu'un décret de paix adopté désigne. Une contribution ne naît pas
 * pendant une clôture (`conflict.contribute` prend son verrou en partage) : la liste est complète.
 */
const contributors = ({ trx, worldId, gameDay }: CloseContext) =>
  trx
    .selectFrom('game.conflict_contributions as k')
    .innerJoin('game.conflicts as c', 'c.id', 'k.conflict_id')
    .select('k.house_id')
    .distinct()
    .where('c.world_id', '=', worldId)
    .where('c.ended_at', 'is', null)
    .where((eb) =>
      eb.or([
        eb('c.end_day', '<=', gameDay),
        eb.exists(
          eb
            .selectFrom('game.decrees as d')
            .select('d.id')
            .where('d.world_id', '=', worldId)
            .where('d.model', '=', 'conflict_peace')
            .where('d.status', '=', 'adopted')
            .where(sql<boolean>`lower(d.params ->> 'conflictId') = c.id::text`),
        ),
      ]),
    )
    .orderBy('k.house_id')
    .execute();

/**
 * Verrous de la Timè des contributeurs des conflits que la clôture peut résoudre, pris avant l'agora, dans l'ordre des
 * maisons, comme `loanDefaultLocks` : une commande qui tient la Timè de sa maison avant l'agora n'attend pas la clôture
 * qui attendrait cette Timè. Sans gain de Timè, rien.
 */
export const conflictHonorLocks: CloseStep = {
  name: 'conflictHonorLocks',
  async run(context) {
    if (!context.config.honor || !context.config.conflicts?.honorGain) return { houses: 0 };
    const houses = await contributors(context);
    for (const { house_id } of houses) await lock(context.trx, `honor:${house_id}`);
    return { houses: houses.length };
  },
};

/**
 * Résolution des conflits (6.5, 5.5, 4.1 ; #742), juste après l'étape des conflits, avant l'entretien : chaque conflit
 * que cette clôture a fini (au terme de ses jours ou par la paix) est résolu une fois. Le score de chaque camp est la
 * somme des valeurs de ses contributions, de maisons et de trésors de ligue (#1230) (`conflictScores`) ; au terme, le camp au plus fort score gagne
 * (`conflictWinner`), aucun à égalité ni après une paix. Le vainqueur lève un tribut (`conflictTribute`) : la part
 * `conflicts.tributeShareBps` du trésor de chaque cité vaincue, à l'obole inférieure, versée à parts égales aux trésors
 * des cités victorieuses par une écriture `conflict.tribute`, sans création de monnaie. Chaque maison qui a contribué
 * gagne `conflicts.honorGain` de Timè, rogné aux bornes, sur sa première contribution, sous les verrous pris par
 * `conflictHonorLocks`. Événement `ConflictResolved`. Verrous : l'agora, puis les trésors des cités des camps par
 * identifiant. La base n'admet qu'une résolution par conflit, dans la transaction qui y met fin : rejouée, la clôture ne
 * résout rien deux fois. Sans section `conflicts`, une résolution sans tribut ni Timè.
 */
export const conflictResolution: CloseStep = {
  name: 'conflictResolution',
  async run({ trx, worldId, gameDay, config, at }) {
    const summary = { resolved: 0, tributeOboles: 0, honorCredited: 0 };
    const ended = await trx
      .selectFrom('game.conflicts as c')
      .leftJoin('game.conflict_resolutions as r', 'r.conflict_id', 'c.id')
      .select(['c.id', 'c.outcome'])
      .where('c.world_id', '=', worldId)
      .where('c.ended_at', '=', sql<Date>`now()`)
      .where('r.conflict_id', 'is', null)
      .orderBy('c.id')
      .execute();
    if (ended.length === 0) return summary;
    await lock(trx, `market:${worldId}`);
    const rules = config.conflicts;
    for (const conflict of ended) {
      at?.(`conflict ${conflict.id}`);
      const outcome = conflict.outcome ?? 'expired';
      const contributions = await trx
        .selectFrom('game.conflict_contributions')
        .select(['id', 'house_id', 'side', 'value_oboles'])
        .where('conflict_id', '=', conflict.id)
        .orderBy('id')
        .execute();
      // Les contributions des trésors de ligue (#1230) comptent au score de leur camp, sans Timè : aucune maison.
      const leagues = await trx
        .selectFrom('game.league_conflict_contributions')
        .select(['side', 'oboles'])
        .where('conflict_id', '=', conflict.id)
        .orderBy('id')
        .execute();
      const scores = conflictScores([
        ...contributions.map((row) => ({ side: row.side, valueOboles: BigInt(row.value_oboles) })),
        ...leagues.map((row) => ({ side: row.side, valueOboles: BigInt(row.oboles) })),
      ]);
      const winner = conflictWinner(outcome, scores);
      const sides = await trx
        .selectFrom('game.conflict_sides')
        .select(['city_id', 'side'])
        .where('conflict_id', '=', conflict.id)
        .orderBy('city_id')
        .execute();
      const shareBps = rules?.tributeShareBps ?? 0;
      const treasuries =
        winner === null || shareBps === 0
          ? []
          : await trx
              .selectFrom('game.accounts')
              .select(['id', 'city_id', 'balance'])
              .where('kind', '=', 'treasury')
              .where('npc_purse', '=', false)
              .where('bank_id', 'is', null)
              .where('league_id', 'is', null)
              .where(
                'city_id',
                'in',
                sides.map((row) => row.city_id),
              )
              .orderBy('id')
              .forUpdate()
              .execute();
      const treasuryOf = new Map(treasuries.map((row) => [row.city_id ?? '', row]));
      const tribute = conflictTribute({
        losers: sides
          .filter((row) => winner !== null && row.side !== winner && treasuryOf.has(row.city_id))
          .map((row) => ({
            cityId: row.city_id,
            balance: BigInt(treasuryOf.get(row.city_id)?.balance ?? 0),
          })),
        winnerCityIds: sides
          .filter((row) => row.side === winner && treasuryOf.has(row.city_id))
          .map((row) => row.city_id),
        shareBps,
      });
      const entry =
        tribute.totalOboles === 0
          ? null
          : await trx
              .insertInto('game.ledger_entries')
              .values({
                world_id: worldId,
                kind: 'conflict.tribute',
                meta: JSON.stringify({ conflictId: conflict.id }),
              })
              .returning('id')
              .executeTakeFirstOrThrow();
      await trx
        .insertInto('game.conflict_resolutions')
        .values({
          conflict_id: conflict.id,
          world_id: worldId,
          outcome,
          resolved_day: gameDay,
          declarer_score: scores.declarer,
          target_score: scores.target,
          winner_side: winner,
          tribute_share_bps: shareBps,
          tribute_oboles: tribute.totalOboles,
          ledger_entry_id: entry?.id ?? null,
        })
        .execute();
      if (entry)
        await trx
          .insertInto('game.ledger_lines')
          .values([
            ...tribute.paid.map((share) => ({
              entry_id: entry.id,
              account_id: treasuryOf.get(share.cityId)?.id ?? '',
              amount: -share.oboles,
            })),
            ...tribute.received.map((share) => ({
              entry_id: entry.id,
              account_id: treasuryOf.get(share.cityId)?.id ?? '',
              amount: share.oboles,
            })),
          ])
          .execute();
      const event = conflictResolvedSchema.parse({
        type: 'ConflictResolved',
        payload: {
          conflictId: conflict.id,
          outcome,
          resolvedDay: gameDay,
          declarerScore: Number(scores.declarer),
          targetScore: Number(scores.target),
          winner,
          tributeOboles: tribute.totalOboles,
          paid: tribute.paid,
          received: tribute.received,
        },
      });
      await trx
        .insertInto('game.domain_events')
        .values({ command_id: null, type: event.type, payload: JSON.stringify(event.payload) })
        .execute();
      summary.resolved += 1;
      summary.tributeOboles += tribute.totalOboles;
      const honor = config.honor;
      const gain = rules?.honorGain ?? 0;
      if (!honor || gain === 0) continue;
      // Première contribution de chaque maison, dans l'ordre des maisons, comme les verrous de `conflictHonorLocks`.
      const first = new Map<string, string>();
      for (const row of contributions)
        if (!first.has(row.house_id)) first.set(row.house_id, row.id);
      for (const [houseId, reference] of [...first].sort(([a], [b]) => (a < b ? -1 : 1))) {
        const written = await recordHonorChange(
          trx,
          { worldId, houseId, reason: 'conflict_contribution', reference, gameDay },
          (balance) =>
            honorChange(balance, 'conflict_contribution', {
              ...honor,
              changes: { conflict_contribution: gain },
            }),
        );
        if (written) summary.honorCredited += 1;
      }
    }
    return summary;
  },
};
