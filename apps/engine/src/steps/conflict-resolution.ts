import { conflictResolvedSchema } from '@oikos/contracts';
import type { Db } from '@oikos/db';
import { conflictScores, conflictTribute, conflictWinner } from '@oikos/sim';
import { sql } from 'kysely';
import type { CloseStep } from '../close';

const lock = (trx: Db, key: string) =>
  sql`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`.execute(trx);

/**
 * Résolution des conflits (6.5, 5.5, 4.1 ; #742), juste après l'étape des conflits, avant l'entretien : chaque conflit
 * que cette clôture a fini (au terme de ses jours ou par la paix) est résolu une fois. Le score de chaque camp est la
 * somme des valeurs de ses contributions (`conflictScores`) ; au terme, le camp au plus fort score gagne
 * (`conflictWinner`), aucun à égalité ni après une paix. Le vainqueur lève un tribut (`conflictTribute`) : la part
 * `conflicts.tributeShareBps` du trésor de chaque cité vaincue, à l'obole inférieure, versée à parts égales aux trésors
 * des cités victorieuses par une écriture `conflict.tribute`, sans création de monnaie. Événement `ConflictResolved`. Verrous : l'agora, puis les trésors des cités des camps par
 * identifiant. La base n'admet qu'une résolution par conflit, dans la transaction qui y met fin : rejouée, la clôture ne
 * résout rien deux fois. Sans section `conflicts`, une résolution sans tribut.
 */
export const conflictResolution: CloseStep = {
  name: 'conflictResolution',
  async run({ trx, worldId, gameDay, config, at }) {
    const summary = { resolved: 0, tributeOboles: 0 };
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
      const scores = conflictScores(
        contributions.map((row) => ({ side: row.side, valueOboles: BigInt(row.value_oboles) })),
      );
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
    }
    return summary;
  },
};
