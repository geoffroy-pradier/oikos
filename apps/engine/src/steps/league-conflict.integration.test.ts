import { randomUUID } from 'node:crypto';
import {
  createConfigLoader,
  ensureInitialConfig,
  INITIAL_CONFIG,
  type GameConfig,
} from '@oikos/config';
import { createDb, serviceRoleUrl } from '@oikos/db';
import { dailyCloseAt, gameDayAt } from '@oikos/sim';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runDailyClose } from '../close';
import { conflictDecrees } from './conflict-decrees';
import { conflictHonorLocks, conflictResolution } from './conflict-resolution';

// Contribution du trésor d'une ligue à un conflit à la clôture (6.5, 5.5, #1230), contre Supabase local. Chaque test a
// son monde de quatre cités : c0 (hégémon) et c1 forment la ligue L et déclarent un embargo à c2 et c3 ; la maison h1 de
// c2 a contribué `target`. Ligue, conflit, décrets adoptés et contributions sont posés gardes levées ; la clôture,
// jouée par `runDailyClose`, les règle sous les gardes de la base.
const DATABASE_URL =
  process.env['DATABASE_URL'] ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const db = createDb(serviceRoleUrl(DATABASE_URL));
const owner = createDb(DATABASE_URL);
const initial = INITIAL_CONFIG as GameConfig;
const END = gameDayAt(new Date(), initial.clock) - 10;
type Models = NonNullable<GameConfig['decrees']>['models'];
const configured = (open = true): GameConfig => {
  const decrees = initial.decrees;
  // Le modèle fermé est retiré, ouvert dans la configuration initiale depuis #1230.
  const models: Models = { ...decrees?.models, conflict_peace: {} };
  delete models.league_conflict_contribution;
  const config: GameConfig = {
    ...initial,
    conflicts: { supplyGoodIds: [], tributeShareBps: 1000, honorGain: 3 },
  };
  if (decrees)
    config.decrees = {
      ...decrees,
      models: open
        ? { ...models, league_conflict_contribution: { minOboles: 1, maxOboles: 700 } }
        : models,
    };
  return config;
};
let loaded: Awaited<ReturnType<ReturnType<typeof createConfigLoader>['at']>>;
const steps = [conflictHonorLocks, conflictDecrees, conflictResolution];

beforeAll(async () => {
  await ensureInitialConfig(db, INITIAL_CONFIG);
  loaded = await createConfigLoader(db).at(new Date());
});
afterAll(() => Promise.all([db.destroy(), owner.destroy()]));

/**
 * Un monde en conflit, le trésor de L (`vault`), la contribution `target` de h1 et les décrets adoptés de contribution
 * (cité, montant), dont le vote finit dans cet ordre. Avec `peace`, des paix adoptées de c0 et c2 votées ensuite.
 */
async function newWorld(vault: number, decrees: [0 | 1, number][], target = 500, peace = false) {
  const [w, conflictId, league, office] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  const c = Array.from({ length: 4 }, () => randomUUID());
  const h = [randomUUID(), randomUUID()];
  const ids = (list: string[]) => `array['${list.join("','")}']::uuid[]`;
  const guards = ['elections', 'offices', 'decrees', 'conflicts', 'conflict_contributions']
    .map((t) => `game.${t}`)
    .concat(['game.leagues', 'game.league_members']);
  const triggers = (state: string) =>
    guards
      .map((t) =>
        t.includes('league')
          ? `alter table ${t} ${state} trigger ${t.slice(5)}_guard;`
          : `alter table ${t} ${state} trigger user;`,
      )
      .join(' ');
  const params = (amount: number) =>
    JSON.stringify({ leagueId: league, conflictId, amountOboles: amount });
  type Posed = [string, number, string, string];
  const posed: Posed[] = [
    ['found', 0, 'league_found', '{}'],
    ['admit', 1, 'league_admit', '{}'],
    ['declare', 0, 'conflict_declare', '{}'],
    ...decrees.map(([city, amount], n): Posed => [
      `k${n}`,
      city,
      'league_conflict_contribution',
      params(amount),
    ]),
    ...(peace
      ? [
          ['p0', 0, 'conflict_peace', JSON.stringify({ conflictId })] as Posed,
          ['p2', 2, 'conflict_peace', JSON.stringify({ conflictId })] as Posed,
        ]
      : []),
  ];
  const decreeIds = new Map(posed.map(([key]) => [key, randomUUID()]));
  const id = (key: string) => decreeIds.get(key) ?? '';
  // Valeurs : des identifiants tirés ici et des entiers, jamais d'entrée extérieure.
  await sql
    .raw(
      `do $f$ begin ${triggers('disable')}
    insert into game.worlds (id, slug, name) values ('${w}', 'l-${w.slice(0, 12)}', 'Ligue en guerre');
    insert into game.cities (id, world_id, slug, name) select id, '${w}', 'c' || n, 'C'
      from unnest(${ids(c)}) with ordinality u (id, n);
    insert into auth.users (id, email) select id, id || '@example.test' from unnest(${ids(h)}) id;
    insert into game.houses (id, world_id, user_id, name, blazon)
      values ('${h[0]}', '${w}', '${h[0]}', 'Alcméonides', '{}'), ('${h[1]}', '${w}', '${h[1]}', 'Bouzyges', '{}');
    with e as (insert into game.elections (world_id, city_id, office, candidacy_opens_at, voting_opens_at, voting_closes_at,
        term_ends_at, tallied_at) values ('${w}', '${c[0]}', 'archon', now() - interval '9 days', now() - interval '8 days',
        now() - interval '7 days', now() + interval '20 days', now()) returning *)
    insert into game.offices (id, world_id, city_id, office, house_id, election_id, starts_at, ends_at)
      select '${office}', world_id, city_id, office, '${h[0]}', id, voting_closes_at, term_ends_at from e;
    insert into game.decrees (id, world_id, city_id, model, params, office_id, proposed_by, proposed_at, voting_closes_at,
        quorum_bps, status, tallied_at, electorate, votes_for, votes_against, applied_at)
      select d.id::uuid, '${w}', (${ids(c)})[d.city + 1], d.model, d.params::jsonb, '${office}', '${h[0]}',
        now() - interval '9 days', now() - interval '3 days' + d.n * interval '1 second', 0,
        case when d.n <= 3 then 'applied' else 'adopted' end, now() - interval '3 days', 0, 0, 0,
        case when d.n <= 3 then now() - interval '3 days' end
      from (values ${posed
        .map(
          ([key, city, model, json], n) =>
            `('${id(key)}', ${city}, '${model}', '${json}', ${n + 1})`,
        )
        .join(', ')}) d (id, city, model, params, n);
    insert into game.leagues (id, world_id, name, hegemon_city_id, founding_decree_id)
      values ('${league}', '${w}', 'Ligue', '${c[0]}', '${id('found')}');
    insert into game.league_members (league_id, world_id, city_id, entry_decree_id)
      values ('${league}', '${w}', '${c[0]}', '${id('found')}'), ('${league}', '${w}', '${c[1]}', '${id('admit')}');
    insert into game.conflicts (id, world_id, kind, declaration_decree_id, declaring_city_id, declaring_league_id,
        target_city_id, effect_bps, start_day, end_day)
      values ('${conflictId}', '${w}', 'embargo', '${id('declare')}', '${c[0]}', '${league}', '${c[2]}', 0, ${END - 5}, ${END});
    insert into game.conflict_sides (conflict_id, world_id, city_id, side)
      select '${conflictId}', '${w}', id, case when n <= 2 then 'declarer' else 'target' end
      from unnest(${ids(c)}) with ordinality u (id, n);
    insert into game.conflict_contributions (world_id, conflict_id, house_id, city_id, side, oboles, supplies_oboles)
      select '${w}', '${conflictId}', '${h[1]}', '${c[2]}', 'target', 0, ${target} where ${target} > 0;
    set constraints all immediate; ${triggers('enable')} set constraints all deferred;
    alter table game.ledger_lines disable trigger ledger_lines_league_treasury;
    with e as (insert into game.ledger_entries (world_id, kind) values ('${w}', 'test.fund') returning id)
    insert into game.ledger_lines (entry_id, account_id, amount)
      select e.id, a.id, case when a.system_key is null then t.amount else -t.amount end
      from e, game.accounts a join (values ('${c[2]}'::uuid, 1005::bigint, null::uuid), (null, ${vault}, '${league}'::uuid)) t (city, amount, league)
        on a.league_id = t.league or (a.city_id = t.city and a.kind = 'treasury' and not a.npc_purse and a.bank_id is null
          and a.league_id is null) or a.system_key = 'faucet_npc_purchases'
      where a.world_id = '${w}' and t.amount > 0;
    set constraints all immediate; alter table game.ledger_lines enable trigger ledger_lines_league_treasury;
  end $f$`,
    )
    .execute(owner);
  const close = (gameDay = END, config = configured()) =>
    runDailyClose(db, {
      worldId: w,
      gameDay,
      closeAt: dailyCloseAt(gameDay, initial.clock),
      config: { at: async () => ({ ...loaded, config }) },
      steps,
      now: new Date(),
    });
  /** Trésor de L, puits, résolution, chaque décret de contribution (état et montant payé ou raison), Timè de h0 et h1. */
  const outcome = async () => {
    const { rows } = await sql<{
      vault: string;
      sink: string;
      resolution: string | null;
      decrees: string[];
      contributions: string;
      honor: string[];
    }>`select (select balance from game.league_vaults() where league_id = ${league}) as vault,
        (select balance from game.accounts where world_id = ${w} and system_key = 'sink_conflict_contributions') as sink,
        (select concat_ws(':', outcome, coalesce(winner_side, '-'), declarer_score || '/' || target_score, tribute_oboles)
          from game.conflict_resolutions where conflict_id = ${conflictId}) as resolution,
        array(select d.status || ':' || coalesce(e.payload ->> 'spentOboles', e.payload ->> 'reason', '')
                || coalesce(':' || (e.payload ->> 'capOboles'), '')
              from game.decrees d left join game.domain_events e on e.payload ->> 'decreeId' = d.id::text
                and e.type in ('DecreeApplied', 'DecreeLapsed')
              where d.world_id = ${w} and d.model = 'league_conflict_contribution' order by d.voting_closes_at) as decrees,
        (select string_agg(side || ':' || oboles, ' ') from game.league_conflict_contributions
          where conflict_id = ${conflictId}) as contributions,
        array(select coalesce((select honor from game.honor where house_id = u.id), 0)
          from unnest(${h}::uuid[]) with ordinality u (id, n) order by n) as honor`.execute(db);
    const row = rows[0];
    return {
      vault: Number(row?.vault),
      sink: Number(row?.sink),
      resolution: row?.resolution ?? null,
      decrees: row?.decrees,
      contributions: row?.contributions ?? null,
      honor: row?.honor.map(Number),
    };
  };
  return { worldId: w, conflictId, league, c, close, outcome };
}

describe('contribution du trésor de ligue à un conflit, à la clôture (#1230)', () => {
  it('payée au puits pendant le conflit, comptée au camp de la ligue à la résolution, une fois même rejouée', async () => {
    const world = await newWorld(1000, [[0, 600]]);
    expect((await world.close(END - 1)).status).toBe('done');
    const paid = {
      vault: 400,
      sink: 600,
      resolution: null,
      decrees: ['applied:600'],
      contributions: 'declarer:600',
      honor: [0, 0],
    };
    expect(await world.outcome()).toEqual(paid);
    expect((await world.close(END - 1)).status).toBe('skipped');
    const again = await db.transaction().execute((trx) =>
      conflictDecrees.run({
        trx,
        worldId: world.worldId,
        gameDay: END - 1,
        closeAt: new Date(),
        config: configured(),
      }),
    );
    expect(again).toMatchObject({ contributed: 0, lapsed: 0 });
    expect(await world.outcome()).toEqual(paid);
    // Au terme : 600 de la ligue contre 500 de h1 ; c2 verse le dixième de ses 1 005 oboles. La ligue ne gagne pas de Timè.
    expect((await world.close()).status).toBe('done');
    expect(await world.outcome()).toEqual({
      ...paid,
      resolution: 'expired:declarer:600/500:100',
      honor: [0, 3],
    });
  });

  it('caducités : hégémon seul, montant ramené au maximum, trésor qui ne couvre pas, vidé, nul', async () => {
    const world = await newWorld(1000, [
      [1, 100],
      [0, 900],
      [0, 301],
      [0, 300],
      [0, 1],
    ]);
    expect((await world.close(END - 1)).status).toBe('done');
    expect(await world.outcome()).toMatchObject({
      vault: 0,
      sink: 1000,
      decrees: [
        'lapsed:not_hegemon',
        'applied:700',
        'lapsed:uncovered:300',
        'applied:300',
        'lapsed:uncovered:0',
      ],
      contributions: 'declarer:700 declarer:300',
    });
  });

  it('modèle fermé, ou conflit fini par la clôture qui la règle : caduque, sans écriture', async () => {
    const closed = await newWorld(1000, [[0, 600]]);
    await closed.close(END - 1, configured(false));
    const intact = { vault: 1000, sink: 0, contributions: null };
    expect(await closed.outcome()).toMatchObject({ ...intact, decrees: ['lapsed:model_closed'] });
    const late = await newWorld(1000, [[0, 600]]);
    await late.close();
    expect(await late.outcome()).toMatchObject({
      ...intact,
      decrees: ['lapsed:conflict_inactive'],
      resolution: 'expired:target:0/500:0',
    });
  });

  it('deux clôtures concurrentes, contribution puis paix : une seule paie et résout, une fois', async () => {
    const world = await newWorld(1000, [[0, 600]], 500, true);
    const runs = await Promise.all([world.close(END - 2), world.close(END - 2)]);
    expect(runs.map((run) => run.status).sort()).toEqual(['done', 'skipped']);
    expect(await world.outcome()).toEqual({
      vault: 400,
      sink: 600,
      resolution: 'peace:-:600/500:0',
      decrees: ['applied:600'],
      contributions: 'declarer:600',
      honor: [0, 3],
    });
  });

  it('une contribution concurrente de la clôture qui résout le conflit attend sa fin, puis est refusée', async () => {
    const world = await newWorld(1000, []);
    let release = () => {};
    const released = new Promise<void>((resolve) => (release = resolve));
    const pid = async (trx: typeof owner) =>
      (await sql<{ pid: number }>`select pg_backend_pid() as pid`.execute(trx)).rows[0]?.pid ?? 0;
    /** Le premier processus que `holder` bloque. */
    const blockedBy = async (holder: number) => {
      for (let tries = 0; tries < 400; tries += 1) {
        const { rows } = await sql<{ pid: number }>`select pid from pg_stat_activity
          where ${holder}::int = any(pg_blocking_pids(pid))`.execute(owner);
        if (rows[0]) return rows[0].pid;
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      throw new Error(`nothing waits on ${holder}`);
    };
    // Un trésor du camp vaincu tenu : la clôture s'arrête au tribut, le conflit déjà fini et verrouillé.
    let held = (_pid: number) => {};
    const holder = new Promise<number>((resolve) => (held = resolve));
    const holding = owner.transaction().execute(async (trx) => {
      await sql`select id from game.accounts where city_id = ${world.c[0]} and kind = 'treasury' and not npc_purse
        and league_id is null for update`.execute(trx);
      held(await pid(trx));
      await released;
    });
    try {
      const closing = world.close();
      const closer = await blockedBy(await holder);
      // Un décret adopté que la clôture n'a pas lu, posé sans déclencheurs, puis la contribution sous les gardes.
      const decree = randomUUID();
      const contributing = owner.transaction().execute(async (trx) => {
        await sql`set local session_replication_role = replica`.execute(trx);
        await sql`insert into game.decrees (id, world_id, city_id, model, params, office_id, proposed_by, proposed_at,
          voting_closes_at, quorum_bps, status, tallied_at, electorate, votes_for, votes_against)
        select ${decree}, world_id, ${world.c[0]}, 'league_conflict_contribution',
          ${JSON.stringify({ leagueId: world.league, conflictId: world.conflictId, amountOboles: 600 })}::jsonb,
          office_id, proposed_by, proposed_at, voting_closes_at, 0, 'adopted', tallied_at, 0, 0, 0
        from game.decrees where world_id = ${world.worldId} and model = 'conflict_declare'`.execute(
          trx,
        );
        await sql`set local session_replication_role = origin`.execute(trx);
        await sql`set local role oikos_service`.execute(trx);
        const { rows } = await sql<{
          id: string;
        }>`insert into game.ledger_entries (world_id, kind, meta)
        values (${world.worldId}, 'conflict.contribution',
          ${JSON.stringify({ leagueId: world.league, decreeId: decree })}::jsonb) returning id`.execute(
          trx,
        );
        await sql`insert into game.league_conflict_contributions (world_id, conflict_id, league_id, decree_id, city_id, side,
          oboles, ledger_entry_id)
        values (${world.worldId}, ${world.conflictId}, ${world.league}, ${decree}, ${world.c[0]}, 'declarer', 600,
          ${rows[0]?.id})`.execute(trx);
      });
      const refused = contributing.then(
        () => null,
        (error: { constraint?: string }) => error.constraint,
      );
      await blockedBy(closer);
      release();
      expect((await closing).status).toBe('done');
      expect(await refused).toBe('league_conflict_contributions_in_progress');
    } finally {
      release();
      await holding;
    }
    expect(await world.outcome()).toMatchObject({
      vault: 1000,
      sink: 0,
      contributions: null,
      resolution: 'expired:target:0/500:0',
    });
  }, 20_000);
});
