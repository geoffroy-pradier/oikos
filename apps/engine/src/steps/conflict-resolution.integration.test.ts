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

// Résolution des conflits à la clôture (6.5, 5.5, 4.1, #742), contre Supabase local. Chaque test a son monde de quatre
// cités : c0 et c1 déclarent un embargo, c2 et c3 sont visées ; la maison a0 est de c0, a1 de c2. Déclaration, conflit,
// camps et contributions sont posés gardes levées ; la clôture du dernier jour, jouée par `runDailyClose`, les règle
// sous les gardes de la base.
const DATABASE_URL =
  process.env['DATABASE_URL'] ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const db = createDb(serviceRoleUrl(DATABASE_URL));
const owner = createDb(DATABASE_URL);
const initial = INITIAL_CONFIG as GameConfig;
const END = gameDayAt(new Date(), initial.clock) - 10;
const RULES = { supplyGoodIds: [], tributeShareBps: 1000, honorGain: 3 };
const configured = (conflicts: GameConfig['conflicts'] | null = RULES): GameConfig => {
  const decrees = initial.decrees;
  const config: GameConfig = { ...initial };
  if (decrees) config.decrees = { ...decrees, models: { ...decrees.models, conflict_peace: {} } };
  // `null` : une version sans section `conflicts` (la configuration initiale en a une depuis #765).
  if (conflicts) config.conflicts = conflicts;
  else delete config.conflicts;
  return config;
};
let loaded: Awaited<ReturnType<ReturnType<typeof createConfigLoader>['at']>>;
const steps = [conflictHonorLocks, conflictDecrees, conflictResolution];

beforeAll(async () => {
  await ensureInitialConfig(db, INITIAL_CONFIG);
  loaded = await createConfigLoader(db).at(new Date());
});
afterAll(() => Promise.all([db.destroy(), owner.destroy()]));

/** Un monde en conflit, ses contributions (maison, valeur) et les trésors des cités visées c2 et c3. */
async function newWorld(contributions: [0 | 1, number][], treasuries = [1005, 0]) {
  const [w, conflictId, decree, office] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  const c = Array.from({ length: 4 }, () => randomUUID());
  const h = [randomUUID(), randomUUID()];
  const tables = ['elections', 'offices', 'decrees', 'conflicts', 'conflict_contributions'];
  const triggers = (state: string) =>
    tables.map((t) => `alter table game.${t} ${state} trigger user;`).join(' ');
  const ids = (list: string[]) => `array['${list.join("','")}']::uuid[]`;
  // Valeurs : des identifiants tirés ici et des entiers, jamais d'entrée extérieure.
  await sql
    .raw(
      `do $f$ begin ${triggers('disable')}
    insert into game.worlds (id, slug, name) values ('${w}', 'r-${w.slice(0, 12)}', 'Conflit');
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
      values ('${decree}', '${w}', '${c[0]}', 'conflict_declare', '{}', '${office}', '${h[0]}', now() - interval '9 days',
        now() - interval '8 days', 0, 'applied', now() - interval '8 days', 0, 0, 0, now() - interval '8 days');
    insert into game.conflicts (id, world_id, kind, declaration_decree_id, declaring_city_id, target_city_id, effect_bps,
        start_day, end_day) values ('${conflictId}', '${w}', 'embargo', '${decree}', '${c[0]}', '${c[2]}', 0, ${END - 5}, ${END});
    insert into game.conflict_sides (conflict_id, world_id, city_id, side)
      select '${conflictId}', '${w}', id, case when n <= 2 then 'declarer' else 'target' end
      from unnest(${ids(c)}) with ordinality u (id, n);
    insert into game.conflict_contributions (world_id, conflict_id, house_id, city_id, side, oboles, supplies_oboles)
      select '${w}', '${conflictId}', (${ids(h)})[x.house + 1], (${ids(c)})[2 * x.house + 1],
        case x.house when 0 then 'declarer' else 'target' end, 0, x.value
      from (values ${contributions.map(([house, value]) => `(${house}, ${value})`).join(', ')}) x (house, value);
    ${triggers('enable')}
    with e as (insert into game.ledger_entries (world_id, kind) select '${w}', 'test.fund'
      where ${Math.max(...treasuries)} > 0 returning id)
    insert into game.ledger_lines (entry_id, account_id, amount)
      select e.id, a.id, case when a.system_key is null then t.amount else -t.amount end
      from e, game.accounts a join (values ('${c[2]}'::uuid, ${treasuries[0]}::bigint), ('${c[3]}', ${treasuries[1]})) t (city, amount)
        on a.city_id = t.city or a.system_key = 'faucet_npc_purchases'
      where a.world_id = '${w}' and t.amount > 0 and (a.system_key is not null or (a.kind = 'treasury' and not a.npc_purse
        and a.bank_id is null and a.league_id is null));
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
  /** Décrets de paix adoptés de c0 puis de c2. */
  const peace = () =>
    sql
      .raw(
        `do $f$ begin alter table game.decrees disable trigger decrees_guard;
    insert into game.decrees (world_id, city_id, model, params, office_id, proposed_by, proposed_at, voting_closes_at,
        quorum_bps, status, tallied_at, electorate, votes_for, votes_against)
      select '${w}', city, 'conflict_peace', '{"conflictId": "${conflictId}"}', '${office}', '${h[0]}', now() - interval '3 days',
        now() - interval '2 days' + n * interval '1 second', 0, 'adopted', now(), 0, 0, 0
      from unnest(array['${c[0]}', '${c[2]}']::uuid[]) with ordinality u (city, n);
    alter table game.decrees enable trigger decrees_guard; end $f$`,
      )
      .execute(owner);
  /** Trésor de chaque cité, résolution, Timè des deux maisons et nombre d'événements de résolution. */
  const outcome = async () => {
    const { rows } = await sql<{
      treasuries: string[];
      resolution: string | null;
      honor: string[];
      events: string;
    }>`select array(select balance from unnest(${c}::uuid[]) with ordinality u (id, n) join game.accounts a
          on a.city_id = u.id and a.kind = 'treasury' and not a.npc_purse and a.bank_id is null and a.league_id is null
          order by n) as treasuries,
        (select concat_ws(':', outcome, coalesce(winner_side, '-'), declarer_score || '/' || target_score, tribute_oboles)
          from game.conflict_resolutions where conflict_id = ${conflictId}) as resolution,
        array(select coalesce((select honor from game.honor where house_id = u.id), 0)
          from unnest(${h}::uuid[]) with ordinality u (id, n) order by n) as honor,
        (select count(*) from game.domain_events where type = 'ConflictResolved'
          and payload ->> 'conflictId' = ${conflictId}) as events`.execute(db);
    const row = rows[0];
    return {
      treasuries: row?.treasuries.map(Number),
      resolution: row?.resolution ?? null,
      honor: row?.honor.map(Number),
      events: Number(row?.events),
    };
  };
  return { worldId: w, close, peace, outcome };
}

describe('résolution des conflits à la clôture (#742)', () => {
  it('le camp le mieux noté lève son tribut, chaque contributeur gagne sa Timè, une fois même rejouée', async () => {
    const world = await newWorld([
      [0, 300],
      [0, 100],
      [1, 250],
    ]);
    expect((await world.close(END - 1)).status).toBe('done');
    expect((await world.outcome()).resolution).toBeNull();
    expect((await world.close()).status).toBe('done');
    // c2 verse le dixième de ses 1 005 oboles, c3, au trésor vide, rien ; c0 et c1 reçoivent 50 chacune.
    const won = {
      treasuries: [50, 50, 905, 0],
      resolution: 'expired:declarer:400/250:100',
      honor: [3, 3],
      events: 1,
    };
    expect(await world.outcome()).toEqual(won);
    expect((await world.close()).status).toBe('skipped');
    const again = await db.transaction().execute((trx) =>
      conflictResolution.run({
        trx,
        worldId: world.worldId,
        gameDay: END + 1,
        closeAt: new Date(),
        config: configured(),
      }),
    );
    expect(again).toEqual({ resolved: 0, tributeOboles: 0, honorCredited: 0 });
    expect(await world.outcome()).toEqual(won);
  });

  it('égalité, trésors vaincus vides, paix avant la fin, configuration sans conflits', async () => {
    const quiet = { treasuries: [0, 0, 1005, 0], events: 1 };
    const tie = await newWorld([
      [0, 250],
      [1, 250],
    ]);
    await tie.close();
    expect(await tie.outcome()).toEqual({
      ...quiet,
      resolution: 'expired:-:250/250:0',
      honor: [3, 3],
    });
    const empty = await newWorld([[1, 10]], [0, 0]);
    await empty.close();
    expect(await empty.outcome()).toEqual({
      treasuries: [0, 0, 0, 0],
      resolution: 'expired:target:0/10:0',
      honor: [0, 3],
      events: 1,
    });
    const peace = await newWorld([
      [0, 900],
      [1, 10],
    ]);
    await peace.peace();
    await peace.close(END - 2);
    expect(await peace.outcome()).toEqual({
      ...quiet,
      resolution: 'peace:-:900/10:0',
      honor: [3, 3],
    });
    const unset = await newWorld([[0, 300]]);
    await unset.close(END, configured(null));
    expect(await unset.outcome()).toEqual({
      ...quiet,
      resolution: 'expired:declarer:300/0:0',
      honor: [0, 0],
    });
  });

  it('deux clôtures concurrentes : une seule résout, une seule fois', async () => {
    const world = await newWorld([
      [0, 300],
      [1, 250],
    ]);
    const runs = await Promise.all([world.close(), world.close()]);
    expect(runs.map((run) => run.status).sort()).toEqual(['done', 'skipped']);
    expect(await world.outcome()).toEqual({
      treasuries: [50, 50, 905, 0],
      resolution: 'expired:declarer:300/250:100',
      honor: [3, 3],
      events: 1,
    });
  });
});
