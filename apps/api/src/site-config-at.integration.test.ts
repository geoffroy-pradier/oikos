import { randomUUID } from 'node:crypto';
import { ensureInitialConfig, INITIAL_CONFIG, type GameConfig } from '@oikos/config';
import { createDb, serviceRoleUrl } from '@oikos/db';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from './app';
import { unlimited } from './rate-limit';
import type { ConfigSource } from './registry';
import { createTelemetry } from './telemetry';
import { TEST_CONFIG, testVerifier } from './test-config';

// Tarifs des commandes de site lus dans leur transaction (#1113, point 4), contre Supabase local : la configuration
// chargée avant la transaction, à l'horloge de l'API, n'est pas celle en vigueur à l'instant de la base (une clôture a
// activé une version entre-temps). Le journal garde la version qui a fixé le prix (#1467), un prêt du temple aussi.
// Chaque test fonde sa maison.
const DATABASE_URL =
  process.env['DATABASE_URL'] ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const db = createDb(serviceRoleUrl(DATABASE_URL));
const owner = createDb(DATABASE_URL);
// La base date un prêt à l'horloge de la configuration en vigueur (#725) : celle de la configuration initiale.
beforeAll(() => ensureInitialConfig(db, INITIAL_CONFIG));
afterAll(() => Promise.all([db.destroy(), owner.destroy()]));

const { sites, starting, recipes } = TEST_CONFIG.config;
const field = recipes.find((candidate) => candidate.id === starting.siteRecipeId);
if (!field) throw new Error('starting recipe missing from the test configuration');
/** Sans salaire ni hébergement : la relance ne paie que l'entretien, celui de la version qui le fixe. */
const priced = (upkeep: number, cost: number, rateBps: number): GameConfig => ({
  ...TEST_CONFIG.config,
  templeTreasury: {
    policyRateBps: rateBps,
    termDays: [7],
    principalCaps: [{ minHonor: 0, maxPrincipal: 1_000 }],
  },
  staff: { dailyWageOboles: { kalliste: 0, elaia: 0, ampelos: 0, halos: 0 } },
  labor: {
    ...TEST_CONFIG.config.labor,
    lodging: { ...TEST_CONFIG.config.labor.lodging, baseOboles: 0 },
  },
  sites: {
    ...sites,
    upkeep: {
      ...sites.upkeep,
      dailyOboles: { ...sites.upkeep.dailyOboles, [field.siteType]: upkeep },
    },
    acquisitionCostOboles: { ...sites.acquisitionCostOboles, [field.siteType]: cost },
  },
});
// Avant la transaction, l'ancien tarif ; dans la transaction, celui de la version activée depuis.
const [OLD_UPKEEP, NEW_UPKEEP, OLD_COST, NEW_COST] = [30, 41, 600, 457];
const [OLD_RATE, NEW_RATE] = [1_000, 1_200];
// Version activée entre le chargement et la transaction : seule elle fait foi au journal (#1467).
const NEW_VERSION = '00000000-0000-7000-8000-00000000c0f2';
// Lectures faites dans une transaction : l'instant demandé doit être celui de la base, pas celui de l'API.
const inTransaction = { reads: 0 };
const loadConfig: ConfigSource = async (at, executor) => {
  if (executor) {
    const { rows } = await sql<{
      now: Date;
    }>`select date_trunc('milliseconds', now()) as now`.execute(executor);
    expect(at.getTime()).toBe(rows[0]?.now.getTime());
    inTransaction.reads += 1;
  }
  return executor
    ? { ...TEST_CONFIG, id: NEW_VERSION, config: priced(NEW_UPKEEP, NEW_COST, NEW_RATE) }
    : { ...TEST_CONFIG, config: priced(OLD_UPKEEP, OLD_COST, OLD_RATE) };
};
const app = createApp({
  db,
  telemetry: createTelemetry(db),
  verifyToken: testVerifier,
  rateLimiter: unlimited,
  loadConfig,
});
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
  const json = (await res.json()) as { data?: Record<string, unknown>; error?: { code: string } };
  return { status: res.status, body: json };
};

/** Maison fondée par la commande réelle ; son champ de départ, mis à l'arrêt il y a une heure. */
async function newPlayer() {
  const user = randomUUID();
  await sql`insert into auth.users (id, email) values (${user}, ${`${user}@example.test`})`.execute(
    owner,
  );
  const name = `Tarif ${[...user.replace(/[^a-f]/g, '')].slice(0, 10).join('')}`;
  const founded = await send(user, 'house.create', {
    cityId: '01900000-0000-7000-8000-000000000101',
    name,
    blazon: { shape: 'hoplon', tincture: 'aegean', emblem: 'owl' },
    birth: { year: 1990, month: 1 },
  });
  const houseId = String(founded.body.data?.['houseId']);
  const site = await db
    .selectFrom('game.sites')
    .select('id')
    .where('house_id', '=', houseId)
    .executeTakeFirstOrThrow();
  // Garde des sites levée le temps d'antidater le cycle et l'arrêt.
  await owner.transaction().execute(async (trx) => {
    await sql`alter table game.sites disable trigger sites_guard`.execute(trx);
    await sql`update game.sites set created_at = now() - interval '2 hours',
      cycle_started_at = now() - interval '2 hours', halted_at = now() - interval '1 hour'
      where id = ${site.id}`.execute(trx);
    await sql`alter table game.sites enable trigger sites_guard`.execute(trx);
  });
  return { user, houseId, siteId: site.id };
}
/** Issue et version journalisées des commandes `command` du compte, dans l'ordre. */
const journalOf = async (user: string, command: string) =>
  (
    await db
      .selectFrom('game.command_log')
      .select(['status', 'config_version_id'])
      .where('user_id', '=', user)
      .where('command', '=', command)
      .orderBy('id')
      .execute()
  ).map((row) => [row.status, row.config_version_id]);
const balanceOf = async (houseId: string) =>
  Number(
    (
      await db
        .selectFrom('game.accounts')
        .select('balance')
        .where('house_id', '=', houseId)
        .where('kind', '=', 'house')
        .executeTakeFirstOrThrow()
    ).balance,
  );

describe('commandes de site : configuration de l’instant de la base (#1113)', () => {
  it('site.restart prélève l’entretien de la version en vigueur dans sa transaction', async () => {
    const player = await newPlayer();
    const before = await balanceOf(player.houseId);
    // Le prix de la configuration chargée avant la transaction n'est plus celui en vigueur : refusé, rien n'est payé.
    const stale = { siteId: player.siteId, expectedUpkeepOboles: OLD_UPKEEP };
    expect(await send(player.user, 'site.restart', stale)).toMatchObject({
      status: 409,
      body: { error: { code: 'PRICE_CHANGED' } },
    });
    expect(await balanceOf(player.houseId)).toBe(before);
    const fresh = { siteId: player.siteId, expectedUpkeepOboles: NEW_UPKEEP };
    expect(await send(player.user, 'site.restart', fresh)).toMatchObject({
      status: 200,
      body: { data: { upkeepOboles: NEW_UPKEEP, wagesOboles: 0, lodgingOboles: 0 } },
    });
    expect(await balanceOf(player.houseId)).toBe(before - NEW_UPKEEP);
    expect(inTransaction.reads).toBeGreaterThan(0);
    // Le refus comme la relance journalisent la version qui a fixé l'entretien, pas celle chargée avant.
    expect(await journalOf(player.user, 'site.restart')).toEqual([
      ['rejected', NEW_VERSION],
      ['ok', NEW_VERSION],
    ]);
  });

  it('site.acquire paie le prix de la version en vigueur dans sa transaction', async () => {
    const player = await newPlayer();
    const before = await balanceOf(player.houseId);
    const stale = { recipeId: field.id, expectedCostOboles: OLD_COST };
    expect(await send(player.user, 'site.acquire', stale)).toMatchObject({
      status: 409,
      body: { error: { code: 'PRICE_CHANGED' } },
    });
    expect(await balanceOf(player.houseId)).toBe(before);
    // Client antérieur, sans prix vu : servi au tarif en vigueur à l'instant de la base.
    expect(await send(player.user, 'site.acquire', { recipeId: field.id })).toMatchObject({
      status: 200,
      body: { data: { costOboles: NEW_COST } },
    });
    expect(await balanceOf(player.houseId)).toBe(before - NEW_COST);
    expect(inTransaction.reads).toBeGreaterThan(0);
    expect(await journalOf(player.user, 'site.acquire')).toEqual([
      ['rejected', NEW_VERSION],
      ['ok', NEW_VERSION],
    ]);
  });

  it('loan.borrowFromTemple prête au taux de la version en vigueur dans sa transaction, celle du journal', async () => {
    const player = await newPlayer();
    const borrow = (rate: number) =>
      send(player.user, 'loan.borrowFromTemple', {
        principal: 100,
        termDays: 7,
        expectedRateBps: rate,
      });
    expect(await borrow(OLD_RATE)).toMatchObject({
      status: 409,
      body: { error: { code: 'RATE_CHANGED' } },
    });
    expect(await borrow(NEW_RATE)).toMatchObject({
      status: 200,
      body: { data: { principal: 100, rateBps: NEW_RATE } },
    });
    expect(await journalOf(player.user, 'loan.borrowFromTemple')).toEqual([
      ['rejected', NEW_VERSION],
      ['ok', NEW_VERSION],
    ]);
  });
});
