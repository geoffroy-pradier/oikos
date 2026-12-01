import { randomUUID } from 'node:crypto';
import { ensureInitialConfig, INITIAL_CONFIG, type GameConfig } from '@oikos/config';
import { createDb, serviceRoleUrl } from '@oikos/db';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { conflictDecrees } from './conflict-decrees';
import { leagueDecrees } from './league-decrees';

// Conflits à la clôture (6.5, #741), contre Supabase local : chaque test a son monde de cinq cités, dont les décrets
// sont posés adoptés garde levée ; l'étape les règle sous les gardes de la base. Les ligues se fondent par leur étape.
const DATABASE_URL =
  process.env['DATABASE_URL'] ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const db = createDb(serviceRoleUrl(DATABASE_URL));
const owner = createDb(DATABASE_URL);
const initial = INITIAL_CONFIG as GameConfig;
const decrees = initial.decrees ?? {
  votingDays: 2,
  quorumBps: 0,
  maxOpenPerCity: 3,
  spendingCapShareBps: 0,
  models: {},
};
const DAY = 400;
const opened: GameConfig = {
  ...initial,
  decrees: {
    ...decrees,
    models: {
      ...decrees.models,
      league_found: {},
      league_join: {},
      league_admit: { maxCities: 5 },
      conflict_declare: {
        kinds: ['embargo', 'privateering'],
        days: 5,
        embargoSurchargeBps: 2500,
        privateeringDelayBps: 4000,
      },
      conflict_peace: {},
    },
  },
};
const done = (counts: Partial<Record<'declared' | 'lapsed', number>>) => ({
  declared: 0,
  lapsed: 0,
  unreadable: 0,
  ...counts,
});

beforeAll(() => ensureInitialConfig(db, INITIAL_CONFIG));
afterAll(() => Promise.all([db.destroy(), owner.destroy()]));

async function newWorld() {
  const [worldId, houseId, userId, officeId] = [
    randomUUID(),
    randomUUID(),
    randomUUID(),
    randomUUID(),
  ];
  const cities: string[] = Array.from({ length: 5 }, () => randomUUID());
  await owner.transaction().execute(async (trx) => {
    for (const table of ['elections', 'offices'])
      await sql`alter table ${sql.table(`game.${table}`)} disable trigger ${sql.ref(`${table}_guard`)}`.execute(
        trx,
      );
    await sql`insert into game.worlds (id, slug, name) values (${worldId}, ${`k-${worldId.slice(0, 12)}`}, 'Test')`.execute(
      trx,
    );
    for (const [index, cityId] of cities.entries())
      await sql`insert into game.cities (id, world_id, slug, name) values (${cityId}, ${worldId}, ${`c${index}`}, 'C')`.execute(
        trx,
      );
    await sql`with player as (insert into auth.users (id, email) values (${userId}, ${`${userId}@example.test`}))
      insert into game.houses (id, world_id, user_id, name, blazon) values (${houseId}, ${worldId}, ${userId}, 'Maison Test', '{}')`.execute(
      trx,
    );
    await sql`with e as (insert into game.elections (world_id, city_id, office, candidacy_opens_at, voting_opens_at, voting_closes_at, term_ends_at, tallied_at)
        values (${worldId}, ${cities[0]}, 'archon', now() - interval '9 days', now() - interval '8 days', now() - interval '7 days', now() + interval '20 days', now())
        returning *)
      insert into game.offices (id, world_id, city_id, office, house_id, election_id, starts_at, ends_at)
      select ${officeId}, world_id, city_id, office, ${houseId}, id, voting_closes_at, term_ends_at from e`.execute(
      trx,
    );
    for (const table of ['elections', 'offices'])
      await sql`alter table ${sql.table(`game.${table}`)} enable trigger ${sql.ref(`${table}_guard`)}`.execute(
        trx,
      );
  });
  let order = 0;
  /** Décret adopté de la cité `city`, posé garde levée ; les suivants finissent leur vote après lui. */
  const adopt = async (city: number, model: string, params: object = {}) => {
    const id = randomUUID();
    order += 1;
    await owner.transaction().execute(async (trx) => {
      await sql`alter table game.decrees disable trigger decrees_guard`.execute(trx);
      await sql`insert into game.decrees (id, world_id, city_id, model, params, office_id, proposed_by, proposed_at,
          voting_closes_at, quorum_bps, status, tallied_at, electorate, votes_for, votes_against)
        values (${id}, ${worldId}, ${cities[city]}, ${model}, ${JSON.stringify(params)}, ${officeId}, ${houseId},
          now() - interval '3 days', now() - interval '2 days' + ${order} * interval '1 second', 0, 'adopted', now(), 0, 0, 0)`.execute(
        trx,
      );
      await sql`alter table game.decrees enable trigger decrees_guard`.execute(trx);
    });
    return id;
  };
  const run = (step: typeof conflictDecrees, config: GameConfig, gameDay: number) =>
    db
      .transaction()
      .execute((trx) => step.run({ trx, worldId, gameDay, closeAt: new Date(), config }));
  const step = (config: GameConfig = opened, gameDay = DAY) =>
    run(conflictDecrees, config, gameDay);
  /** Ligue de c0 et c1, fondée puis admise par l'étape des ligues. */
  const league = async () => {
    await adopt(0, 'league_found', { name: 'Ligue de Délos' });
    await run(leagueDecrees, opened, DAY);
    const query = db.selectFrom('game.leagues').select('id').where('world_id', '=', worldId);
    const { id } = await query.executeTakeFirstOrThrow();
    await adopt(0, 'league_admit', {
      joinDecreeId: await adopt(1, 'league_join', { leagueId: id }),
    });
    await run(leagueDecrees, opened, DAY);
    return id;
  };
  const city = (id: unknown) => `c${cities.indexOf(String(id))}`;
  /** Événements de conflit du monde et caducités de ses décrets, cités nommées `c0` à `c4`. */
  const events = async () =>
    (
      await sql<{
        type: string;
        payload: Record<string, unknown>;
      }>`select type, payload from game.domain_events
        where (type in ('ConflictDeclared', 'ConflictEnded') and payload ->> 'cityId' = any(${cities}::text[]))
           or (type = 'DecreeLapsed' and payload -> 'decree' ->> 'model' like 'conflict_%'
               and payload ->> 'cityId' = any(${cities}::text[]))
        order by seq`.execute(db)
    ).rows.map(({ type, payload }) =>
      type === 'DecreeLapsed'
        ? `${type}:${city(payload['cityId'])}:${String(payload['reason'])}`
        : [
            type,
            payload['kind'],
            (payload['declarers'] as string[]).map(city).sort().join('+'),
            (payload['targets'] as string[]).map(city).sort().join('+'),
            payload['outcome'] ?? `${String(payload['effectBps'])}@${String(payload['endDay'])}`,
          ].join(':'),
    );
  const conflict = () =>
    db
      .selectFrom('game.conflicts')
      .selectAll()
      .where('world_id', '=', worldId)
      .orderBy('id')
      .execute();
  return { adopt, step, league, events, conflict, cities };
}

describe('conflits à la clôture', () => {
  it('déclaration : la ligue de la cité entre au conflit ; une seconde entre les mêmes camps est caduque', async () => {
    const world = await newWorld();
    const leagueId = await world.league();
    const [c0, , c2] = world.cities;
    await world.adopt(0, 'conflict_declare', { kind: 'embargo', targetCityId: c2 });
    await world.adopt(1, 'conflict_declare', { kind: 'privateering', targetCityId: c2 });
    await world.adopt(3, 'conflict_declare', { kind: 'privateering', targetLeagueId: leagueId });
    expect(await world.step()).toEqual(done({ declared: 2, lapsed: 1 }));
    expect(await world.step()).toEqual(done({}));
    expect(await world.events()).toEqual([
      'ConflictDeclared:embargo:c0+c1:c2:2500@405',
      'DecreeLapsed:c1:in_conflict',
      'ConflictDeclared:privateering:c3:c0+c1:4000@405',
    ]);
    const [embargo] = await world.conflict();
    expect(embargo).toMatchObject({
      declaring_city_id: c0,
      declaring_league_id: leagueId,
      target_city_id: c2,
      target_league_id: null,
      effect_bps: 2500,
      start_day: DAY,
      end_day: DAY + 5,
      ended_at: null,
    });
  });
});
