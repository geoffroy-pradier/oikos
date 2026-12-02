import { randomUUID } from 'node:crypto';
import { createDb, serviceRoleUrl } from '@oikos/db';
import { sql } from 'kysely';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from './app';
import { unlimited } from './rate-limit';
import { createTelemetry } from './telemetry';
import { TEST_CONFIG, testVerifier } from './test-config';

// Travailleurs offerts par la cité (#258) : `house.create`, `site.acquire` et `site.setRecipe` refusent
// un site que la cité ne peut plus pourvoir, sans rien prélever. Contre Supabase local, chaque test dans
// son monde, à une cité dont tous les thètes travaillent.
const DATABASE_URL =
  process.env['DATABASE_URL'] ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const db = createDb(serviceRoleUrl(DATABASE_URL));
const owner = createDb(DATABASE_URL);
const labor = { ...TEST_CONFIG.config.labor, workingShareBps: { thetes: 10_000 } };
const app = createApp({
  db,
  telemetry: createTelemetry(db),
  verifyToken: testVerifier,
  rateLimiter: unlimited,
  loadConfig: async () => ({ ...TEST_CONFIG, config: { ...TEST_CONFIG.config, labor } }),
});
afterAll(() => Promise.all([db.destroy(), owner.destroy()]));

const send = async (user: string, command: string, body: unknown) => {
  const res = await app.request(`/api/commands/${command}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${user}`,
      'Idempotency-Key': randomUUID(),
    },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
};
const refused = (code: string) => ({ status: 409, body: { ok: false, error: { code } } });

/** Un monde, Kallistè et ses `thetes` thètes, tous travailleurs. */
async function newCity(thetes: number) {
  const [worldId, cityId] = [randomUUID(), randomUUID()];
  await sql`with world as (insert into game.worlds (id, slug, name) values (${worldId}, ${`w-${worldId.slice(0, 12)}`}, 'Travail')),
    city as (insert into game.cities (id, world_id, slug, name) values (${cityId}, ${worldId}, 'kalliste', 'Kallistè'))
    insert into game.npc_population (world_id, city_id, class_id, population) values (${worldId}, ${cityId}, 'thetes', ${thetes})`.execute(
    owner,
  );
  return cityId;
}
/** Fonde une maison dans la cité par la commande réelle : son champ de départ emploie 4 travailleurs. */
async function found(cityId: string) {
  const user = randomUUID();
  await sql`insert into auth.users (id, email) values (${user}, ${`${user}@example.test`})`.execute(
    owner,
  );
  const name = `Travail ${[...user.replace(/[^a-f]/g, '')].slice(0, 10).join('')}`;
  const blazon = { shape: 'hoplon', tincture: 'aegean', emblem: 'owl' };
  const birth = { year: 1990, month: 1 };
  return { user, founded: await send(user, 'house.create', { cityId, name, blazon, birth }) };
}
const stateOf = async (user: string) => {
  const { rows } = await sql<{ houses: string; balance: string | null; sites: string[] }>`select
    (select count(*) from game.houses where user_id = ${user}) as houses,
    (select a.balance from game.accounts a join game.houses h on h.id = a.house_id where h.user_id = ${user}) as balance,
    (select coalesce(array_agg(s.recipe_id order by s.created_at), '{}') from game.sites s
      join game.houses h on h.id = s.house_id where h.user_id = ${user}) as sites`.execute(db);
  const row = rows[0];
  const balance = row?.balance ?? null;
  return {
    houses: Number(row?.houses),
    balance: balance === null ? null : Number(balance),
    sites: row?.sites ?? [],
  };
};

describe('travailleurs offerts par la cité (#258)', () => {
  it('fondation : le champ de départ demande 4 travailleurs ; sans eux, ni maison, ni dotation', async () => {
    const cityId = await newCity(6);
    const alice = await found(cityId);
    expect(alice.founded.status).toBe(200);
    const bob = await found(cityId);
    expect(bob.founded).toMatchObject(refused('NO_WORKERS_AVAILABLE'));
    expect(await stateOf(bob.user)).toEqual({ houses: 0, balance: null, sites: [] });
    // Une maison déjà fondée l'apprend avant le manque de travailleurs.
    expect(
      await send(alice.user, 'house.create', {
        cityId,
        name: 'Seconde maison',
        blazon: { shape: 'hoplon', tincture: 'aegean', emblem: 'owl' },
        birth: { year: 1990, month: 1 },
      }),
    ).toMatchObject(refused('HOUSE_ALREADY_EXISTS'));
  });

  it('acquisition et changement de recette : refusés au-delà de l’offre, sans rien prélever', async () => {
    const cityId = await newCity(6);
    const { user } = await found(cityId);
    const grant = TEST_CONFIG.config.starting.grantOboles;
    // 4 + 2 : l'offre est pleine, exactement.
    expect(await send(user, 'site.acquire', { recipeId: 'mill_flour' })).toMatchObject({
      status: 200,
    });
    const paid = grant - (TEST_CONFIG.config.sites.acquisitionCostOboles['workshop'] ?? 0);
    expect(await stateOf(user)).toMatchObject({ balance: paid });
    expect(await send(user, 'site.acquire', { recipeId: 'press_oil' })).toMatchObject(
      refused('NO_WORKERS_AVAILABLE'),
    );
    expect(await stateOf(user)).toEqual({
      houses: 1,
      balance: paid,
      sites: ['grow_wheat', 'mill_flour'],
    });
    const { id: mill } = await db
      .selectFrom('game.sites')
      .select('id')
      .where('recipe_id', '=', 'mill_flour')
      .where('city_id', '=', cityId)
      .executeTakeFirstOrThrow();
    // Le tissage en demande 3 : un de plus que la farine, refusé ; le pain en demande autant, admis.
    expect(
      await send(user, 'site.setRecipe', { siteId: mill, recipeId: 'weave_cloth' }),
    ).toMatchObject(refused('NO_WORKERS_AVAILABLE'));
    expect(
      await send(user, 'site.setRecipe', { siteId: mill, recipeId: 'bake_bread' }),
    ).toMatchObject({ status: 200 });
    // La population tombe sous l'emploi : rien ne s'arrête, mais rien de nouveau ne s'ouvre.
    await owner.transaction().execute(async (trx) => {
      await sql`alter table game.npc_population disable trigger npc_population_guard`.execute(trx);
      await sql`update game.npc_population set population = 3 where city_id = ${cityId}`.execute(
        trx,
      );
      await sql`alter table game.npc_population enable trigger npc_population_guard`.execute(trx);
    });
    expect(await send(user, 'site.acquire', { recipeId: 'grow_wheat' })).toMatchObject(
      refused('NO_WORKERS_AVAILABLE'),
    );
    expect((await stateOf(user)).sites).toEqual(['grow_wheat', 'bake_bread']);
  });

  it('concurrence : deux acquisitions pour les deux derniers travailleurs, une seule passe', async () => {
    const cityId = await newCity(10);
    const [alice, bob] = [await found(cityId), await found(cityId)];
    const results = await Promise.all(
      [alice, bob].map(({ user }) => send(user, 'site.acquire', { recipeId: 'mill_flour' })),
    );
    expect(results.map((result) => result.status).sort()).toEqual([200, 409]);
    expect(results.find((result) => result.status === 409)).toMatchObject(
      refused('NO_WORKERS_AVAILABLE'),
    );
    const { rows } = await sql<{ n: string }>`select count(*) as n from game.sites
      where city_id = ${cityId}`.execute(db);
    expect(Number(rows[0]?.n)).toBe(3);
  });

  it('configuration neutre (aucune classe travailleuse) : l’offre est sans limite', async () => {
    const cityId = await newCity(0);
    const neutral = createApp({
      db,
      telemetry: createTelemetry(db),
      verifyToken: testVerifier,
      rateLimiter: unlimited,
      loadConfig: async () => TEST_CONFIG,
    });
    const user = randomUUID();
    await sql`insert into auth.users (id, email) values (${user}, ${`${user}@example.test`})`.execute(
      owner,
    );
    const res = await neutral.request('/api/commands/house.create', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${user}`,
        'Idempotency-Key': randomUUID(),
      },
      body: JSON.stringify({
        cityId,
        name: `Neutre ${[...user.replace(/[^a-f]/g, '')].slice(0, 10).join('')}`,
        blazon: { shape: 'hoplon', tincture: 'aegean', emblem: 'owl' },
        birth: { year: 1990, month: 1 },
      }),
    });
    expect(res.status).toBe(200);
  });
});

describe('relance d’un site : salaire et hébergement du jour (#258)', () => {
  /**
   * Une maison fondée dans une cité neuve, son champ à l'arrêt depuis une heure, et le marché du travail
   * de la dernière clôture de la cité : salaire 7, hébergement 3. Avec `townhouse`, la maison possède une
   * maison de ville (4 logements) dans la cité.
   */
  async function haltedField(townhouse: boolean) {
    const cityId = await newCity(1_000);
    const { user, founded } = await found(cityId);
    const houseId = (founded.body['data'] as { houseId: string }).houseId;
    const { id: siteId, world_id: worldId } = await db
      .selectFrom('game.sites')
      .select(['id', 'world_id'])
      .where('house_id', '=', houseId)
      .executeTakeFirstOrThrow();
    const day = 1_000;
    await owner.transaction().execute(async (trx) => {
      await sql`alter table game.sites disable trigger sites_guard`.execute(trx);
      await sql`update game.sites set created_at = now() - interval '2 hours',
        cycle_started_at = now() - interval '2 hours', halted_at = now() - interval '1 hour'
        where id = ${siteId}`.execute(trx);
      await sql`alter table game.sites enable trigger sites_guard`.execute(trx);
      await sql`insert into game.labor_market (world_id, city_id, game_day, supply, employed, unhoused, wage_oboles, lodging_oboles)
        values (${worldId}, ${cityId}, ${day}, null, 4, 4, 7, 3)`.execute(trx);
      await sql`insert into game.daily_closes (world_id, game_day, close_at, config_version_id)
        select ${worldId}, ${day}, now() - interval '1 day', id from config.versions limit 1`.execute(
        trx,
      );
    });
    if (townhouse) {
      const { rows } = await sql<{
        id: string;
      }>`insert into game.properties (world_id, city_id, size_id, lot)
        values (${worldId}, ${cityId}, 'townhouse', 1) returning id`.execute(owner);
      await owner.transaction().execute(async (trx) => {
        await sql`alter table game.properties disable trigger properties_guard`.execute(trx);
        await sql`update game.properties set owner_house_id = ${houseId}, acquired_at = now()
          where id = ${rows[0]?.id}`.execute(trx);
        await sql`alter table game.properties enable trigger properties_guard`.execute(trx);
      });
    }
    return { user, houseId, siteId };
  }
  const UPKEEP = TEST_CONFIG.config.sites.upkeep.dailyOboles['field'] ?? 0;
  /** Écritures de relance de la maison : nature, montant de la trésorerie, puits ou bourse des PNJ (#632). */
  const entriesOf = async (houseId: string) =>
    (
      await sql<{
        kind: string;
        amount: string;
        sink: string;
      }>`select e.kind, l.amount, coalesce(s.system_key, 'npc_purse') as sink
        from game.ledger_entries e
        join game.ledger_lines l on l.entry_id = e.id join game.accounts a on a.id = l.account_id
        join game.ledger_lines ls on ls.entry_id = e.id left join game.accounts s on s.id = ls.account_id
        left join game.npc_purses() p on p.account_id = ls.account_id
        where e.kind in ('upkeep.restart', 'lodging.restart') and e.meta->>'houseId' = ${houseId}
          and a.kind = 'house' and (s.kind = 'system' or p.account_id is not null) and ls.amount = -l.amount
        order by e.kind, l.amount`.execute(db)
    ).rows.map((row) => [row.kind, Number(row.amount), row.sink]);

  it('sans logement : quatre nuits au prix du jour en plus ; un prix vu sans elles est refusé', async () => {
    const { user, houseId, siteId } = await haltedField(false);
    const due = UPKEEP + 4 * 7 + 4 * 3;
    expect(
      await send(user, 'site.restart', { siteId, expectedUpkeepOboles: UPKEEP + 4 * 7 }),
    ).toMatchObject(refused('PRICE_CHANGED'));
    expect(await entriesOf(houseId)).toEqual([]);
    expect(await send(user, 'site.restart', { siteId, expectedUpkeepOboles: due })).toMatchObject({
      status: 200,
      body: { data: { upkeepOboles: UPKEEP, wagesOboles: 28, lodgingOboles: 12 } },
    });
    expect(await entriesOf(houseId)).toEqual([
      ['lodging.restart', -12, 'npc_purse'],
      ['upkeep.restart', -UPKEEP, 'sink_upkeep'],
      ['upkeep.restart', -28, 'npc_purse'],
    ]);
    const { rows } = await sql<{ payload: unknown }>`select payload from game.domain_events
      where type = 'SiteRestarted' and payload->>'siteId' = ${siteId}`.execute(db);
    expect(rows[0]?.payload).toMatchObject({ wagesOboles: 28, lodgingOboles: 12 });
  });

  it('logée par ses biens : salaire du jour, aucun hébergement', async () => {
    const { user, houseId, siteId } = await haltedField(true);
    expect(
      await send(user, 'site.restart', { siteId, expectedUpkeepOboles: UPKEEP + 28 }),
    ).toMatchObject({ status: 200, body: { data: { lodgingOboles: 0 } } });
    expect(await entriesOf(houseId)).toEqual([
      ['upkeep.restart', -UPKEEP, 'sink_upkeep'],
      ['upkeep.restart', -28, 'npc_purse'],
    ]);
  });

  it('un atelier déserté ou un site fermé, plus anciens, ne prennent pas les logements (#1097)', async () => {
    const { user, houseId, siteId } = await haltedField(true);
    // Deux champs plus anciens de la maison dans la cité : l'un déserté jusqu'à demain, l'autre fermé.
    await owner.transaction().execute(async (trx) => {
      await sql`set local session_replication_role = replica`.execute(trx);
      const { rows } = await sql<{ id: string; closed: boolean }>`insert into game.sites
          (world_id, house_id, city_id, recipe_id, created_at, cycle_started_at, closed_at)
        select s.world_id, s.house_id, s.city_id, s.recipe_id, now() - interval '3 hours', now() - interval '3 hours', c.at
        from game.sites s, (values (null::timestamptz), (now())) c (at) where s.id = ${siteId}
        returning id, closed_at is not null as closed`.execute(trx);
      await sql`insert into game.nemesis_omens (world_id, house_id, model, text_fr, text_en, omen_day, due_day, outcome,
          settled_day, settled_at, relief, site_id, resumes_at)
        select world_id, house_id, 'artisan_desertion', 'Présage', 'Omen', 1, 2, 'struck', 2, now(), 1, id,
          now() + interval '1 day'
        from game.sites where id = ${rows.find((row) => !row.closed)?.id}`.execute(trx);
    });
    expect(
      await send(user, 'site.restart', { siteId, expectedUpkeepOboles: UPKEEP + 28 }),
    ).toMatchObject({ status: 200, body: { data: { lodgingOboles: 0 } } });
    expect(await entriesOf(houseId)).toEqual([
      ['upkeep.restart', -UPKEEP, 'sink_upkeep'],
      ['upkeep.restart', -28, 'npc_purse'],
    ]);
  });

  it('un site fermé d’une maison PNJ (#717) rend ses travailleurs : l’acquisition passe', async () => {
    // Neuf thètes : le champ de départ (4) et le champ de la maison PNJ (4) en emploient huit.
    const cityId = await newCity(9);
    const { rows } = await sql<{
      world_id: string;
    }>`select world_id from game.cities where id = ${cityId}`.execute(owner);
    const worldId = rows[0]?.world_id ?? '';
    const npc = await sql<{
      id: string;
    }>`insert into game.houses (world_id, user_id, name, blazon, kind)
      values (${worldId}, null, ${`Greniers ${cityId.slice(0, 6).replace(/[^a-f]/g, 'x')}`}, '{}', 'npc') returning id`.execute(
      owner,
    );
    const npcId = npc.rows[0]?.id ?? '';
    await sql`insert into game.sites (world_id, house_id, city_id, recipe_id)
      values (${worldId}, ${npcId}, ${cityId}, 'grow_wheat')`.execute(owner);
    const { user } = await found(cityId);
    // Le moulin en demande deux de plus : dix pour neuf, refusé.
    expect(await send(user, 'site.acquire', { recipeId: 'mill_flour' })).toMatchObject(
      refused('NO_WORKERS_AVAILABLE'),
    );
    // La maison PNJ ferme son champ : ses quatre travailleurs sont rendus, le moulin passe.
    await sql`update game.sites set closed_at = now() where house_id = ${npcId}`.execute(owner);
    expect(await send(user, 'site.acquire', { recipeId: 'mill_flour' })).toMatchObject({
      status: 200,
    });
    expect((await stateOf(user)).sites).toEqual(['grow_wheat', 'mill_flour']);
  });
});
