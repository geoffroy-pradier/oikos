import {
  conflictDeclaredSchema,
  decreeLapsedSchema,
  decreeProposalSchema,
  type CONFLICT_DECLARE_LAPSE_REASONS,
  type DecreeParams,
  type DecreeProposal,
  type DomainEvent,
} from '@oikos/contracts';
import type { Db } from '@oikos/db';
import { sql } from 'kysely';
import type { CloseContext, CloseStep } from '../close';

const MODELS = ['conflict_declare'] as const;
type LapseReason = (typeof CONFLICT_DECLARE_LAPSE_REASONS)[number] | 'model_closed';
type Due = { id: string; city_id: string };
type Models = NonNullable<CloseContext['config']['decrees']>['models'];
type Outcome = { events: DomainEvent[] } | { lapsed: LapseReason };

/**
 * Conflits (6.3, 6.5 ; #741), après les décrets de taux et de dépense, sous le verrou de l'agora du monde qu'ils prennent
 * aussi : un départ validé après la clôture paie le droit de port et suit les routes du conflit tel qu'elle l'a laissé.
 * Chaque décret adopté de déclaration du monde est réglé une fois, dans l'ordre de la fin de leur vote, contre la
 * configuration, les ligues et les conflits du moment : appliqué avec son conflit (la base écrit ses camps), ou caduc
 * (`DecreeLapsed`, avec sa raison). La durée et l'effet du conflit sont ceux de la configuration à sa déclaration. Ni
 * monnaie ni stock ; la base garde chaque effet et n'admet qu'un règlement par décret : rejouée, l'étape ne fait rien de
 * plus. Un décret aux paramètres illisibles reste adopté, compté. La paix et le terme viennent ensuite.
 */
export const conflictDecrees: CloseStep = {
  name: 'conflictDecrees',
  async run({ trx, worldId, gameDay, config, at }) {
    const summary = { declared: 0, lapsed: 0, unreadable: 0 };
    const due = await trx
      .selectFrom('game.decrees')
      .select(['id', 'city_id', 'model', 'params'])
      .where('world_id', '=', worldId)
      .where('status', '=', 'adopted')
      .where('model', 'in', MODELS)
      .orderBy('voting_closes_at')
      .orderBy('id')
      .execute();
    if (due.length === 0) return summary;
    await sql`select pg_advisory_xact_lock(hashtextextended(${`market:${worldId}`}, 0))`.execute(
      trx,
    );
    const models: Models = config.decrees?.models ?? {};
    for (const row of due) {
      at?.(`decree ${row.id}`);
      const locked = await trx
        .selectFrom('game.decrees')
        .select('id')
        .where('id', '=', row.id)
        .where('status', '=', 'adopted')
        .forUpdate()
        .executeTakeFirst();
      if (!locked) continue;
      const parsed = decreeProposalSchema.safeParse({ model: row.model, params: row.params });
      const decree = parsed.success ? parsed.data : null;
      const outcome = decree && (await settle(trx, worldId, gameDay, row, decree, models));
      if (!decree || !outcome) {
        console.error(`Decree ${row.id} has unreadable parameters: left adopted`);
        summary.unreadable += 1;
        continue;
      }
      if ('lapsed' in outcome) {
        await trx
          .updateTable('game.decrees')
          .set({ status: 'lapsed' })
          .where('id', '=', row.id)
          .execute();
        const event = decreeLapsedSchema.parse({
          type: 'DecreeLapsed',
          payload: { decreeId: row.id, cityId: row.city_id, decree, reason: outcome.lapsed },
        });
        await announce(trx, [event]);
        summary.lapsed += 1;
        continue;
      }
      await announce(trx, outcome.events);
      summary.declared += 1;
    }
    return summary;
  },
};

const announce = async (trx: Db, events: readonly DomainEvent[]) => {
  for (const event of events)
    await trx
      .insertInto('game.domain_events')
      .values({ command_id: null, type: event.type, payload: JSON.stringify(event.payload) })
      .execute();
};
const apply = (trx: Db, decreeId: string) =>
  trx
    .updateTable('game.decrees')
    .set({ status: 'applied', applied_at: sql<Date>`now()` })
    .where('id', '=', decreeId)
    .execute();

const CLOSED: Outcome = { lapsed: 'model_closed' };
async function settle(
  trx: Db,
  worldId: string,
  gameDay: number,
  row: Due,
  decree: DecreeProposal,
  models: Models,
): Promise<Outcome | null> {
  switch (decree.model) {
    case 'conflict_declare': {
      const rules = models.conflict_declare;
      if (!rules) return CLOSED;
      if (!rules.kinds.includes(decree.params.kind)) return { lapsed: 'kind_closed' };
      return declare(trx, worldId, gameDay, row, decree.params, rules);
    }
    default:
      return null;
  }
}

async function declare(
  trx: Db,
  worldId: string,
  gameDay: number,
  row: Due,
  params: DecreeParams<'conflict_declare'>,
  rules: NonNullable<Models['conflict_declare']>,
): Promise<Outcome> {
  const targetCityId = 'targetCityId' in params ? params.targetCityId : null;
  const targetLeagueId = 'targetLeagueId' in params ? params.targetLeagueId : null;
  const { rows } = await sql<{
    obstacle: LapseReason | null;
    declaring_league_id: string | null;
    target_league_id: string | null;
  }>`select game.conflict_obstacle(${worldId}, ${row.city_id}, ${targetCityId}, ${targetLeagueId}) as obstacle,
       (select league_id from game.league_members where city_id = ${row.city_id} and left_at is null)
         as declaring_league_id,
       game.conflict_target_league(${targetCityId}, ${targetLeagueId}) as target_league_id`.execute(
    trx,
  );
  const read = rows[0];
  if (!read) throw new Error('conflict_obstacle returned no row');
  if (read.obstacle) return { lapsed: read.obstacle };
  const effectBps =
    params.kind === 'embargo'
      ? rules.embargoSurchargeBps
      : params.kind === 'privateering'
        ? rules.privateeringDelayBps
        : 0;
  const conflict = await trx
    .insertInto('game.conflicts')
    .values({
      world_id: worldId,
      kind: params.kind,
      declaration_decree_id: row.id,
      declaring_city_id: row.city_id,
      declaring_league_id: read.declaring_league_id,
      target_city_id: targetCityId,
      target_league_id: read.target_league_id,
      effect_bps: effectBps,
      start_day: gameDay,
      end_day: gameDay + rules.days,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  await apply(trx, row.id);
  const payload = {
    ...(await describe(trx, conflict.id)),
    decreeId: row.id,
    effectBps,
    startDay: gameDay,
    endDay: gameDay + rules.days,
  };
  return { events: [conflictDeclaredSchema.parse({ type: 'ConflictDeclared', payload })] };
}

/** Le conflit tel que ses événements le portent : sa cible, ses ligues nommées et ses camps. */
async function describe(trx: Db, conflictId: string) {
  const conflict = await trx
    .selectFrom('game.conflicts as c')
    .leftJoin('game.leagues as d', 'd.id', 'c.declaring_league_id')
    .leftJoin('game.leagues as t', 't.id', 'c.target_league_id')
    .select([
      'c.kind',
      'c.declaring_city_id',
      'c.target_city_id',
      'c.declaring_league_id',
      'd.name as declaring_league_name',
      'c.target_league_id',
      't.name as target_league_name',
    ])
    .where('c.id', '=', conflictId)
    .executeTakeFirstOrThrow();
  const sides = await trx
    .selectFrom('game.conflict_sides')
    .select(['city_id', 'side'])
    .where('conflict_id', '=', conflictId)
    .orderBy('city_id')
    .execute();
  const league = (leagueId: string | null, name: string | null) =>
    leagueId && name ? { leagueId, name } : null;
  return {
    conflictId,
    kind: conflict.kind,
    cityId: conflict.declaring_city_id,
    declaringLeague: league(conflict.declaring_league_id, conflict.declaring_league_name),
    targetCityId: conflict.target_city_id,
    targetLeague: league(conflict.target_league_id, conflict.target_league_name),
    declarers: sides.filter((s) => s.side === 'declarer').map((s) => s.city_id),
    targets: sides.filter((s) => s.side === 'target').map((s) => s.city_id),
  };
}
