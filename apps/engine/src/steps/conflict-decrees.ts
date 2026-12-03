import {
  conflictDeclaredSchema,
  conflictEndedSchema,
  decreeAppliedSchema,
  decreeLapsedSchema,
  decreeProposalSchema,
  type CONFLICT_DECLARE_LAPSE_REASONS,
  type CONFLICT_PEACE_LAPSE_REASONS,
  type LEAGUE_CONFLICT_CONTRIBUTION_LAPSE_REASONS,
  type ConflictOutcome,
  type DecreeParams,
  type DecreeProposal,
  type DomainEvent,
} from '@oikos/contracts';
import { leagueConflictCamp, lockLeagueTreasury, type Db } from '@oikos/db';
import { leagueConflictContributionDecision } from '@oikos/sim';
import { sql } from 'kysely';
import type { CloseContext, CloseStep } from '../close';

const MODELS = ['conflict_declare', 'conflict_peace', 'league_conflict_contribution'] as const;
type LapseReason =
  | (typeof CONFLICT_DECLARE_LAPSE_REASONS)[number]
  | (typeof CONFLICT_PEACE_LAPSE_REASONS)[number]
  | (typeof LEAGUE_CONFLICT_CONTRIBUTION_LAPSE_REASONS)[number]
  | 'model_closed';
type Due = { id: string; city_id: string };
type Models = NonNullable<CloseContext['config']['decrees']>['models'];
type Outcome =
  | { events: DomainEvent[]; ended?: boolean; spentOboles?: number }
  | { lapsed: LapseReason; capOboles?: number };

/**
 * Conflits (6.3, 6.5 ; #741), après les décrets de taux et de dépense, sous le verrou de l'agora du monde qu'ils prennent
 * aussi : un départ validé après la clôture paie le droit de port et suit les routes du conflit tel qu'elle l'a laissé.
 * D'abord, chaque conflit en cours dont le dernier jour est atteint (`end_day`, le jour que la clôture ouvre) expire.
 * Puis chaque décret adopté de déclaration ou de paix du monde est réglé une fois, dans l'ordre de la fin de leur vote,
 * contre la configuration, les ligues et les conflits du moment : déclaration appliquée avec son conflit (la base écrit
 * ses camps), paix appliquée par une cité d'un camp, qui finit le conflit si l'autre camp a déjà la sienne ; ou caducité
 * (`DecreeLapsed`, avec sa raison). La durée et l'effet du conflit sont ceux de la configuration à sa déclaration.
 * Une contribution de ligue (#1230), réglée dans le même ordre, après l'expiration des conflits finis, paie du trésor de
 * la ligue au puits `sink_conflict_contributions` (`DecreeApplied`) ; c'est la seule monnaie de l'étape, et aucun stock.
 * La base garde chaque effet et n'admet qu'un règlement par décret : rejouée, l'étape ne fait rien de plus. Un décret
 * aux paramètres illisibles reste adopté, compté.
 */
export const conflictDecrees: CloseStep = {
  name: 'conflictDecrees',
  async run({ trx, worldId, gameDay, config, at }) {
    const summary = {
      declared: 0,
      peace: 0,
      expired: 0,
      lapsed: 0,
      unreadable: 0,
      contributed: 0,
      contributedOboles: 0,
    };
    const due = await trx
      .selectFrom('game.decrees')
      .select(['id', 'city_id', 'model', 'params'])
      .where('world_id', '=', worldId)
      .where('status', '=', 'adopted')
      .where('model', 'in', MODELS)
      .orderBy('voting_closes_at')
      .orderBy('id')
      .execute();
    const expiring = await trx
      .selectFrom('game.conflicts')
      .select('id')
      .where('world_id', '=', worldId)
      .where('ended_at', 'is', null)
      .where('end_day', '<=', gameDay)
      .orderBy('id')
      .execute();
    if (due.length === 0 && expiring.length === 0) return summary;
    await sql`select pg_advisory_xact_lock(hashtextextended(${`market:${worldId}`}, 0))`.execute(
      trx,
    );
    for (const { id } of expiring) {
      at?.(`conflict ${id}`);
      const event = await end(trx, id, 'expired', gameDay, null);
      if (!event) continue;
      await announce(trx, [event]);
      summary.expired += 1;
    }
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
        const cap = outcome.capOboles === undefined ? {} : { capOboles: outcome.capOboles };
        const event = decreeLapsedSchema.parse({
          type: 'DecreeLapsed',
          payload: {
            decreeId: row.id,
            cityId: row.city_id,
            decree,
            reason: outcome.lapsed,
            ...cap,
          },
        });
        await announce(trx, [event]);
        summary.lapsed += 1;
        continue;
      }
      await announce(trx, outcome.events);
      if (decree.model === 'conflict_declare') summary.declared += 1;
      else if (outcome.ended) summary.peace += 1;
      if (outcome.spentOboles !== undefined) {
        summary.contributed += 1;
        summary.contributedOboles += outcome.spentOboles;
      }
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
    case 'conflict_peace':
      return models.conflict_peace ? peace(trx, worldId, gameDay, row, decree.params) : CLOSED;
    case 'league_conflict_contribution': {
      const rules = models.league_conflict_contribution;
      return rules ? contribute(trx, worldId, gameDay, row, decree, rules.maxOboles) : CLOSED;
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

/**
 * Paix d'une cité d'un camp d'un conflit en cours du monde, verrouillé : appliquée, elle finit le conflit si une cité de
 * l'autre camp a déjà appliqué la sienne, sous ce décret-ci.
 */
async function peace(
  trx: Db,
  worldId: string,
  gameDay: number,
  row: Due,
  { conflictId }: DecreeParams<'conflict_peace'>,
): Promise<Outcome> {
  const conflict = await trx
    .selectFrom('game.conflicts')
    .select('id')
    .where('id', '=', conflictId)
    .where('world_id', '=', worldId)
    .where('ended_at', 'is', null)
    .forUpdate()
    .executeTakeFirst();
  if (!conflict) return { lapsed: 'conflict_inactive' };
  const mine = await trx
    .selectFrom('game.conflict_sides')
    .select('side')
    .where('conflict_id', '=', conflict.id)
    .where('city_id', '=', row.city_id)
    .executeTakeFirst();
  if (!mine) return { lapsed: 'not_in_conflict' };
  await apply(trx, row.id);
  const other = await trx
    .selectFrom('game.decrees as d')
    .innerJoin('game.conflict_sides as s', 's.city_id', 'd.city_id')
    .select('d.id')
    .where('s.conflict_id', '=', conflict.id)
    .where('s.side', '<>', mine.side)
    .where('d.model', '=', 'conflict_peace')
    .where('d.status', '=', 'applied')
    .where(sql<boolean>`lower(d.params ->> 'conflictId') = ${conflict.id}`)
    .executeTakeFirst();
  if (!other) return { events: [] };
  const ended = await end(trx, conflict.id, 'peace', gameDay, row.id);
  return { events: ended ? [ended] : [], ended: true };
}

/**
 * Contribution du trésor d'une ligue à un conflit (#1230), contre les ligues et les conflits du moment : la ligue en
 * activité, la cité du décret son hégémon, le conflit en cours, la ligue entrée au conflit et son hégémon dans son camp
 * (`leagueConflictCamp`). Sous les verrous du puits puis du trésor de la ligue, que la clôture seule mouvemente, le
 * montant voté, ramené au maximum du modèle en vigueur, est payé s'il tient dans le trésor
 * (`leagueConflictContributionDecision`) : une écriture `conflict.contribution` de deux lignes, la contribution au camp
 * de la ligue et le décret appliqué ; sinon caduc (`uncovered`), avec ce que le trésor permettait.
 */
async function contribute(
  trx: Db,
  worldId: string,
  gameDay: number,
  row: Due,
  decree: Extract<DecreeProposal, { model: 'league_conflict_contribution' }>,
  maxOboles: number,
): Promise<Outcome> {
  const { leagueId, conflictId, amountOboles } = decree.params;
  const camp = await leagueConflictCamp(trx, {
    worldId,
    cityId: row.city_id,
    leagueId,
    conflictId,
  });
  if ('obstacle' in camp) return { lapsed: camp.obstacle };
  const sink = await trx
    .selectFrom('game.accounts')
    .select('id')
    .where('world_id', '=', worldId)
    .where('system_key', '=', 'sink_conflict_contributions')
    .forUpdate()
    .executeTakeFirst();
  const vault = await lockLeagueTreasury(trx, leagueId);
  if (!sink || !vault) throw new Error(`World ${worldId} lacks a conflict contribution account`);
  const decision = leagueConflictContributionDecision({
    treasury: vault.balance,
    amountOboles,
    maxOboles,
  });
  if (!decision.applied)
    return decision.reason === 'uncovered'
      ? { lapsed: 'uncovered', capOboles: decision.capOboles }
      : CLOSED;
  const spentOboles = decision.spentOboles;
  const entry = await trx
    .insertInto('game.ledger_entries')
    .values({
      world_id: worldId,
      kind: 'conflict.contribution',
      meta: JSON.stringify({ leagueId, decreeId: row.id, conflictId, gameDay }),
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  await trx
    .insertInto('game.league_conflict_contributions')
    .values({
      world_id: worldId,
      conflict_id: conflictId,
      league_id: leagueId,
      decree_id: row.id,
      city_id: row.city_id,
      side: camp.side,
      oboles: spentOboles,
      ledger_entry_id: entry.id,
    })
    .execute();
  await trx
    .insertInto('game.ledger_lines')
    .values([
      { entry_id: entry.id, account_id: vault.accountId, amount: -spentOboles },
      { entry_id: entry.id, account_id: sink.id, amount: spentOboles },
    ])
    .execute();
  await apply(trx, row.id);
  const event = decreeAppliedSchema.parse({
    type: 'DecreeApplied',
    payload: { decreeId: row.id, cityId: row.city_id, decree, spentOboles },
  });
  return { events: [event], spentOboles };
}

/** Fin d'un conflit en cours, et son événement à annoncer ; rien s'il a déjà pris fin. */
async function end(
  trx: Db,
  conflictId: string,
  outcome: ConflictOutcome,
  gameDay: number,
  peaceDecreeId: string | null,
): Promise<DomainEvent | null> {
  const ended = await trx
    .updateTable('game.conflicts')
    .set({
      ended_at: sql<Date>`now()`,
      ended_day: gameDay,
      outcome,
      peace_decree_id: peaceDecreeId,
    })
    .where('id', '=', conflictId)
    .where('ended_at', 'is', null)
    .returning('id')
    .executeTakeFirst();
  if (!ended) return null;
  const payload = {
    ...(await describe(trx, conflictId)),
    outcome,
    decreeId: peaceDecreeId,
    endedDay: gameDay,
  };
  return conflictEndedSchema.parse({ type: 'ConflictEnded', payload });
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
