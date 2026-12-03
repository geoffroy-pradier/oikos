import { sql } from 'kysely';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from './app';
import { unlimited } from './rate-limit';
import type { ConfigSource } from './registry';
import { createTelemetry } from './telemetry';
import { TEST_CONFIG, testVerifier } from './test-config';
import {
  balanceOf,
  db,
  depart,
  ELAIA,
  newShipowner,
  neutralSea,
  owner,
  pricedConfig,
  untouched,
} from './voyage.integration-fixtures';

// Tarif d'un départ lu dans sa transaction (#1467), contre Supabase local : la configuration chargée avant la
// transaction n'est pas celle en vigueur à l'instant de la base (une clôture a activé une version entre-temps).
// Le départ paie le droit de port de la version de la transaction, que le journal garde.
afterAll(() => Promise.all([db.destroy(), owner.destroy()]));

// 30 de provisions dans les deux versions ; droit de port à Elaia (×1,25) : ⌈41 × 1,25⌉ = 52 avant, 48 × 1,25 = 60 après.
const [OLD_COST, NEW_COST] = [30 + 52, 30 + 60];
const [OLD, NEW] = [pricedConfig(30, 41, 12_500), pricedConfig(30, 48, 12_500)];
// Version activée entre le chargement et la transaction : seule elle fait foi au journal.
const NEW_VERSION = '00000000-0000-7000-8000-00000000c0f3';
const inTransaction = { reads: 0 };
const loadConfig: ConfigSource = async (at, executor) => {
  if (executor) {
    // L'instant demandé dans la transaction est celui de la base, pas celui de l'API.
    const { rows } = await sql<{
      now: Date;
    }>`select date_trunc('milliseconds', now()) as now`.execute(executor);
    expect(at.getTime()).toBe(rows[0]?.now.getTime());
    inTransaction.reads += 1;
  }
  const base = neutralSea(TEST_CONFIG.config);
  return executor
    ? { ...TEST_CONFIG, id: NEW_VERSION, config: NEW(base) }
    : { ...TEST_CONFIG, config: OLD(base) };
};
const app = createApp({
  db,
  telemetry: createTelemetry(db),
  verifyToken: testVerifier,
  rateLimiter: unlimited,
  loadConfig,
});

describe('voyage.depart : configuration de l’instant de la base (#1467)', () => {
  it('paie le droit de port de la version en vigueur dans sa transaction, celle du journal', async () => {
    const player = await newShipowner();
    const balance = await balanceOf({ houseId: player.houseId });
    const before = {
      provisions: await balanceOf({ key: 'sink_voyage_provisions' }),
      dues: await balanceOf({ key: 'sink_port_dues' }),
      elaia: await balanceOf({ cityId: ELAIA }),
    };
    // Le coût de la configuration chargée avant la transaction n'est plus celui en vigueur : refusé, rien ne bouge.
    expect(await depart(player, { expectedCostOboles: OLD_COST }, undefined, app)).toMatchObject({
      status: 409,
      body: {
        error: { code: 'PRICE_CHANGED', message: `This voyage now costs ${NEW_COST} oboles.` },
      },
    });
    await untouched(player, balance);
    const sailed = await depart(player, { expectedCostOboles: NEW_COST }, undefined, app);
    expect(sailed).toMatchObject({
      status: 200,
      body: { data: { provisionsOboles: 30, portDuesOboles: 60, costOboles: NEW_COST } },
    });
    // La trésorerie est débitée du seul nouveau coût ; la moitié du droit de port est détruite, l'autre va à Elaia.
    expect(await balanceOf({ houseId: player.houseId })).toBe(balance - NEW_COST);
    expect(await balanceOf({ key: 'sink_voyage_provisions' })).toBe(before.provisions + 30);
    expect(await balanceOf({ key: 'sink_port_dues' })).toBe(before.dues + 30);
    expect(await balanceOf({ cityId: ELAIA })).toBe(before.elaia + 30);
    expect(inTransaction.reads).toBeGreaterThan(0);
    // Le refus comme le départ journalisent la version qui a fixé le coût, pas celle chargée avant.
    const journal = await db
      .selectFrom('game.command_log')
      .select(['status', 'config_version_id'])
      .where('user_id', '=', player.user)
      .where('command', '=', 'voyage.depart')
      .orderBy('id')
      .execute();
    expect(journal.map((row) => [row.status, row.config_version_id])).toEqual([
      ['rejected', NEW_VERSION],
      ['ok', NEW_VERSION],
    ]);
  });
});
