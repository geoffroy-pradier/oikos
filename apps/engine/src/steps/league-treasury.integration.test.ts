import { randomUUID } from 'node:crypto';
import {
  createConfigLoader,
  ensureInitialConfig,
  INITIAL_CONFIG,
  type GameConfig,
  type LoadedConfig,
} from '@oikos/config';
import { createDb, serviceRoleUrl } from '@oikos/db';
import { dailyCloseAt, gameDayAt } from '@oikos/sim';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeWorld } from '../scheduler';
import { decreeSpending } from './decree-spending';
import { leagueDecrees } from './league-decrees';

// Trésor commun des ligues à la clôture (6.5, #738), contre Supabase local : chaque test a son monde de trois cités,
// c0 à c2, chacune avec 4 000 oboles au trésor. La ligue L de c0 (hégémon) et c1 est posée garde levée ; c2 n'en est
// pas. Les décrets sont posés adoptés garde levée ; la clôture les règle sous les gardes de la base.
const DATABASE_URL =
  process.env['DATABASE_URL'] ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const db = createDb(serviceRoleUrl(DATABASE_URL));
const owner = createDb(DATABASE_URL);
const clock = { tickMinutes: 10, dailyCloseHour: 4, timezone: 'Europe/Paris', seasonDays: 7 };
const initial = INITIAL_CONFIG as GameConfig;
if (!initial.decrees) throw new Error('decrees expected in the initial config');
// Plafond d'un décret : 25 % du trésor ; contribution de 1 à 5 000 oboles ; départ ouvert.
const config: GameConfig = {
  ...initial,
  clock,
  decrees: {
    ...initial.decrees,
    spendingCapShareBps: 2_500,
    models: {
      ...initial.decrees.models,
      league_leave: {},
      league_contribution: { minOboles: 1, maxOboles: 5_000 },
    },
  },
};
let active: LoadedConfig;
const loads = (given: GameConfig) => ({
  at: async () => ({ ...active, config: given }),
  byId: createConfigLoader(db).byId,
});
const TODAY = gameDayAt(new Date(), clock);
const close = (worldId: string, day = TODAY, given = config) =>
  closeWorld(db, {
    worldId,
    now: dailyCloseAt(day, clock),
    config: loads(given),
    steps: [leagueDecrees, decreeSpending],
  });

beforeAll(async () => {
  await ensureInitialConfig(db, INITIAL_CONFIG);
  active = await createConfigLoader(db).at(new Date());
});
afterAll(() => Promise.all([db.destroy(), owner.destroy()]));

async function newWorld() {
  const [worldId, houseId, userId, officeId, foundingId] = Array.from({ length: 5 }, () =>
    randomUUID(),
  );
  const cities: string[] = Array.from({ length: 3 }, () => randomUUID());
  const guards = ['elections', 'offices', 'decrees', 'league_members'];
  let order = 0;
  const insertDecree = (city: number, model: string, params: object, id = randomUUID()) => {
    order += 1;
    return sql`insert into game.decrees (id, world_id, city_id, model, params, office_id, proposed_by, proposed_at,
        voting_closes_at, quorum_bps, status, tallied_at, electorate, votes_for, votes_against)
      values (${id}, ${worldId}, ${cities[city]}, ${model}, ${JSON.stringify(params)}, ${officeId}, ${houseId},
        now() - interval '9 days', now() - interval '8 days' + ${order} * interval '1 second', 0, 'adopted', now(), 0, 0, 0)`;
  };
  await owner.transaction().execute(async (trx) => {
    for (const table of guards)
      await sql`alter table ${sql.table(`game.${table}`)} disable trigger ${sql.ref(`${table}_guard`)}`.execute(
        trx,
      );
    await sql`insert into game.worlds (id, slug, name) values (${worldId}, ${`t-${worldId?.slice(0, 12)}`}, 'Test')`.execute(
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
        values (${worldId}, ${cities[0]}, 'archon', now() - interval '12 days', now() - interval '11 days', now() - interval '10 days', now() + interval '20 days', now())
        returning *)
      insert into game.offices (id, world_id, city_id, office, house_id, election_id, starts_at, ends_at)
      select ${officeId}, world_id, city_id, office, ${houseId}, id, voting_closes_at, term_ends_at from e`.execute(
      trx,
    );
    await insertDecree(0, 'league_found', { name: 'Ligue de Délos' }, foundingId).execute(trx);
    await sql`insert into game.leagues (world_id, name, hegemon_city_id, founding_decree_id)
      values (${worldId}, 'Ligue de Délos', ${cities[0]}, ${foundingId})`.execute(trx);
    const entry = randomUUID();
    await insertDecree(1, 'league_admit', { joinDecreeId: entry }, entry).execute(trx);
    // La fondation et l'admission sont réglées : la clôture ne les reprend pas.
    await sql`update game.decrees set status = 'applied', applied_at = now() where id in (${foundingId}, ${entry})`.execute(
      trx,
    );
    await sql`insert into game.league_members (league_id, world_id, city_id, entry_decree_id)
      select l.id, l.world_id, c.city, c.decree from game.leagues l,
        (values (${cities[0]}::uuid, ${foundingId}::uuid), (${cities[1]}::uuid, ${entry}::uuid)) c (city, decree)
      where l.founding_decree_id = ${foundingId}`.execute(trx);
    await sql`with e as (insert into game.ledger_entries (world_id, kind) values (${worldId}, 'test.seed') returning id)
      insert into game.ledger_lines (entry_id, account_id, amount)
      select e.id, a.id, case when a.kind = 'treasury' then 4000 else -12000 end from e, game.accounts a
      where a.world_id = ${worldId} and ((a.kind = 'treasury' and not a.npc_purse and a.league_id is null)
        or a.system_key = 'faucet_npc_purchases')`.execute(trx);
    for (const table of guards)
      await sql`alter table ${sql.table(`game.${table}`)} enable trigger ${sql.ref(`${table}_guard`)}`.execute(
        trx,
      );
  });
  const league = await owner
    .selectFrom('game.leagues')
    .select('id')
    .where('founding_decree_id', '=', foundingId ?? '')
    .executeTakeFirstOrThrow();
  /** Décret adopté de la cité `city`, posé garde levée ; les suivants finissent leur vote après lui. */
  const decree = async (city: number, model: string, params: object = {}) => {
    const id = randomUUID();
    await owner.transaction().execute(async (trx) => {
      await sql`alter table game.decrees disable trigger decrees_guard`.execute(trx);
      await insertDecree(city, model, params, id).execute(trx);
      await sql`alter table game.decrees enable trigger decrees_guard`.execute(trx);
    });
    return id;
  };
  const contribution = (city: number, amountOboles: number, leagueId = league.id) =>
    decree(city, 'league_contribution', { leagueId, amountOboles });
  /** Soldes : trésor de chaque cité (`c0` à `c2`) et de la ligue (`L`). */
  const balances = async () =>
    Object.fromEntries(
      (
        await sql<{ city_id: string; league_id: string | null; balance: string }>`
          select city_id, league_id, balance from game.accounts
          where world_id = ${worldId} and kind = 'treasury' and not npc_purse`.execute(owner)
      ).rows.map((row) => [
        row.league_id ? 'L' : `c${cities.indexOf(row.city_id)}`,
        Number(row.balance),
      ]),
    );
  /** Événements de la clôture, cités nommées `c0` à `c2`. */
  const events = async () =>
    (
      await sql<{ type: string; payload: Record<string, unknown> }>`
        select type, payload from game.domain_events
        where type in ('DecreeApplied', 'DecreeLapsed', 'LeagueTreasuryShared')
          and (payload ->> 'cityId' = any(${cities}::text[]) or payload ->> 'leagueId' = ${league.id})
        order by seq`.execute(db)
    ).rows.map(({ type, payload }) =>
      [
        type,
        `c${cities.indexOf(payload['cityId'] as string)}`,
        payload['spentOboles'] ?? payload['reason'] ?? '',
        ...((payload['shares'] as { cityId: string; oboles: number }[] | undefined) ?? []).map(
          (share) => `c${cities.indexOf(share.cityId)}=${share.oboles}`,
        ),
      ].join(':'),
    );
  return { worldId: worldId ?? '', leagueId: league.id, decree, contribution, balances, events };
}

describe('trésor commun des ligues à la clôture', () => {
  it('contributions : payées dans la part du trésor, caduques non couvertes ou hors de la ligue ; une fois, même concurrente', async () => {
    const world = await newWorld();
    const paid = await world.contribution(0, 600);
    const tooMuch = await world.contribution(1, 2_000);
    const outsider = await world.contribution(2, 300);
    const bounded = await world.contribution(0, 6_000);
    const elsewhere = await world.contribution(1, 100, randomUUID());
    const runs = await Promise.all([1, 2, 3].map(() => close(world.worldId)));
    expect(runs.flat()).toEqual([TODAY]);
    // Plafonds : 1 000 (25 % de 4 000) ; 5 000 ramené au maximum passe le plafond de 850 (25 % de 3 400).
    expect(await world.events()).toEqual([
      'DecreeApplied:c0:600',
      'DecreeLapsed:c1:uncovered',
      'DecreeLapsed:c2:not_in_league',
      'DecreeLapsed:c0:uncovered',
      'DecreeLapsed:c1:not_in_league',
    ]);
    expect(await world.balances()).toEqual({ c0: 3_400, c1: 4_000, c2: 4_000, L: 600 });
    const states = await db
      .selectFrom('game.decrees')
      .select(['id', 'status', 'settled_day'])
      .where('id', 'in', [paid, tooMuch, outsider, bounded, elsewhere])
      .execute();
    expect(states.every((row) => row.settled_day === TODAY)).toBe(true);
    expect(states.filter((row) => row.status === 'applied').map((row) => row.id)).toEqual([paid]);
    // Rejouée : rien de plus.
    expect(await close(world.worldId)).toEqual([]);
    expect(await world.balances()).toEqual({ c0: 3_400, c1: 4_000, c2: 4_000, L: 600 });
  });

  it('départ et contribution d’une cité dans la même clôture : le départ, réglé avant, rend la contribution caduque', async () => {
    const world = await newWorld();
    // La contribution finit son vote avant le départ ; `leagueDecrees` passe pourtant avant `decreeSpending`.
    await world.contribution(0, 100);
    await world.decree(0, 'league_leave');
    expect(await close(world.worldId)).toEqual([TODAY]);
    expect(await world.events()).toEqual(['DecreeLapsed:c0:not_in_league']);
    expect(await world.balances()).toEqual({ c0: 4_000, c1: 4_000, c2: 4_000, L: 0 });
    const left = await db
      .selectFrom('game.league_members')
      .select('exit_reason')
      .where('league_id', '=', world.leagueId)
      .orderBy('exit_reason')
      .execute();
    expect(left.map((row) => row.exit_reason)).toEqual(['dissolved', 'left']);
  });

  it('modèle fermé : caduque d’abord pour cette raison, même hors de la ligue', async () => {
    const world = await newWorld();
    await world.contribution(0, 100);
    await world.contribution(2, 100);
    const decrees = config.decrees ?? initial.decrees;
    const closed: GameConfig = {
      ...config,
      ...(decrees && {
        decrees: { ...decrees, models: { ...decrees.models, league_contribution: undefined } },
      }),
    };
    expect(await close(world.worldId, TODAY, closed)).toEqual([TODAY]);
    expect(await world.events()).toEqual([
      'DecreeLapsed:c0:model_closed',
      'DecreeLapsed:c2:model_closed',
    ]);
    expect((await world.balances())['L']).toBe(0);
  });

  it('dissolution : la ligue verse tout son trésor à sa dernière cité, l’hégémon qui part ne reprend rien', async () => {
    const world = await newWorld();
    await world.contribution(0, 601);
    await world.contribution(1, 400);
    expect(await close(world.worldId, TODAY - 1)).toEqual([TODAY - 1]);
    expect(await world.balances()).toEqual({ c0: 3_399, c1: 3_600, c2: 4_000, L: 1_001 });
    // c0, hégémon, part : L réduite à c1 se dissout ; une contribution de c1 réglée ensuite est caduque.
    await world.decree(0, 'league_leave');
    await world.contribution(1, 10);
    expect(await close(world.worldId)).toEqual([TODAY]);
    expect(await world.balances()).toEqual({ c0: 3_399, c1: 4_601, c2: 4_000, L: 0 });
    expect((await world.events()).slice(2)).toEqual([
      'DecreeLapsed:c1:not_in_league',
      'LeagueTreasuryShared:c-1::c1=1001',
    ]);
    const summary = await sql<{ summary: Record<string, Record<string, number>> }>`
      select summary from game.daily_closes where world_id = ${world.worldId} and game_day = ${TODAY}`.execute(
      db,
    );
    expect(summary.rows[0]?.summary['decreeSpending']?.['leaguesShared']).toBe(1);
    const flows = await sql<{ kind: string; lines: number }>`
      select e.kind, count(l.id)::int as lines from game.ledger_entries e join game.ledger_lines l on l.entry_id = e.id
      where e.world_id = ${world.worldId} and e.kind = 'league.dissolution' group by e.kind`.execute(
      owner,
    );
    expect(flows.rows).toEqual([{ kind: 'league.dissolution', lines: 2 }]);
  });
});
