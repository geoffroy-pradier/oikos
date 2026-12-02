import { randomUUID } from 'node:crypto';
import { ensureInitialConfig, INITIAL_CONFIG } from '@oikos/config';
import { voyageArrivals } from '@oikos/engine';
import { createRng, tickIndexAt, tickStart } from '@oikos/sim';
import type { BuybackPreview, RetiredUsage } from '@oikos/contracts';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { farCloseClock, TEST_CONFIG } from './test-config';
import {
  appWithConfig,
  balanceOf,
  db,
  depart,
  ELAIA,
  give,
  newShipowner,
  owner,
  send,
  stockOf,
  WORLD,
} from './voyage.integration-fixtures';

// Un bien en mer (relecture du domaine D2, #1093) : sa cargaison, sortie du stock au départ, y revient à
// l'arrivée. Tant qu'elle est en mer, une version qui retire le bien est refusée et le rachat aussi.
beforeAll(() => ensureInitialConfig(db, INITIAL_CONFIG));
afterAll(() => Promise.all([db.destroy(), owner.destroy()]));
const RELIC = `relic_${randomUUID().replace(/-/g, '').slice(0, 10)}`;
const clock = farCloseClock(new Date());
const relic = { id: RELIC, tier: 'finished' as const, referencePriceOboles: 40, elasticity: 1 };
const app = appWithConfig((config) => ({ ...config, clock, goods: [...config.goods, relic] }));
const { tickMinutes } = TEST_CONFIG.config.clock;

const newUser = async (role?: 'super_admin' | 'game_designer', grantedBy: string | null = null) => {
  const id = randomUUID();
  await sql`insert into auth.users (id, email) values (${id}, ${`${id}@example.test`})`.execute(
    owner,
  );
  if (role) {
    const granted = { user_id: id, role, granted_by: grantedBy };
    await owner.insertInto('admin.roles').values(granted).execute();
  }
  return id;
};
/** Ce qu'Olympe dit du bien sous la version, et le rachat qu'elle propose, lus comme l'écran les lit. */
const usageOf = async (root: string, versionId: string) => {
  const res = await app.request('/api/admin/config/versions', {
    headers: { authorization: `Bearer ${root}` },
  });
  const { data } = (await res.json()) as {
    data: { versions: { id: string; retiredInUse: RetiredUsage }[]; buybacks: BuybackPreview[] };
  };
  const version = data.versions.find((candidate) => candidate.id === versionId);
  return {
    goods: version?.retiredInUse.goods.filter((good) => good.goodId === RELIC),
    totals: data.buybacks.find((entry) => entry.goodId === RELIC)?.totals,
  };
};
/** Le voyage échoit au début du tick en cours (garde levée le temps de l'antidater), puis le moteur l'arrive. */
async function arrive(voyageId: string) {
  const tick = tickStart(tickIndexAt(new Date(), tickMinutes), tickMinutes);
  await owner.transaction().execute(async (trx) => {
    await sql`alter table game.voyages disable trigger voyages_guard, disable trigger voyages_settled`.execute(
      trx,
    );
    await sql`update game.voyages set departed_at = ${tick}::timestamptz - interval '4 hours',
      arrives_at = ${tick} where id = ${voyageId}`.execute(trx);
    await sql`alter table game.voyages enable trigger voyages_guard, enable trigger voyages_settled`.execute(
      trx,
    );
  });
  const index = tickIndexAt(tick, tickMinutes);
  const flags = { dailyClose: false, seasonSwitch: false, catchUp: false };
  const step = { worldId: WORLD, index, scheduledAt: tick, config: TEST_CONFIG.config, ...flags };
  await db
    .transaction()
    .execute((trx) => voyageArrivals.run({ trx, ...step, rng: createRng('0') }));
}

describe('bien retiré encore en mer (#1093)', () => {
  it('refuse la programmation et le rachat tant que la cargaison est en mer ; après l’arrivée, tout passe', async () => {
    const rootId = await newUser('super_admin');
    const [root, designer] = [`aal2:${rootId}`, `aal2:${await newUser('game_designer', rootId)}`];
    const player = await newShipowner();
    await give(player.houseId, RELIC, 30);
    const cargo = [{ goodId: RELIC, quantity: 30 }];
    const left = await depart(player, { cargo }, undefined, app);
    expect(left.status).toBe(200);
    expect(await stockOf(player.houseId, RELIC)).toBe(0);

    const published = await send(
      designer,
      'admin.publishConfig',
      { config: { ...TEST_CONFIG.config, clock } },
      undefined,
      app,
    );
    const versionId = published.body.data.versionId as string;
    // Seule la cargaison en mer porte le bien : Olympe la nomme sous la version, la programmation est refusée.
    const usage = { goodId: RELIC, houses: 1, openOrders: 0, escrowOboles: 0 };
    expect((await usageOf(root, versionId)).goods).toEqual([{ ...usage, quantity: 0, atSea: 30 }]);
    const schedule = () =>
      send(root, 'admin.scheduleConfig', { versionId, confirmRetiredInUse: true }, undefined, app);
    expect(await schedule()).toMatchObject({
      status: 409,
      body: { error: { code: 'CONFIG_GOOD_IN_USE' } },
    });

    // 10 unités de plus à quai. Rachat refusé sans rien écrire, avec les totaux montrés (ce stock seul, qui
    // suffirait sans le refus) comme avec ceux qu'il y aura à l'arrivée.
    await give(player.houseId, RELIC, 10);
    const atSea = await usageOf(root, versionId);
    expect(atSea.goods).toEqual([{ ...usage, quantity: 10, atSea: 30 }]);
    expect(atSea.totals).toEqual({ houses: 1, units: 10, cancelledOrders: 0, oboles: 400 });
    const balance = await balanceOf({ houseId: player.houseId });
    const arrived = { houses: 1, units: 40, cancelledOrders: 0, oboles: 1600 };
    for (const expected of [atSea.totals, arrived]) {
      const refused = await send(
        root,
        'admin.buyBackGood',
        { goodId: RELIC, versionId, expected },
        undefined,
        app,
      );
      expect(refused).toMatchObject({ status: 409, body: { error: { code: 'GOOD_AT_SEA' } } });
    }
    expect(await balanceOf({ houseId: player.houseId })).toBe(balance);
    expect(await stockOf(player.houseId, RELIC)).toBe(10);
    const bought = await sql`select 1 from game.stock_ledger
      where good_id = ${RELIC} and to_system = 'good_buyback'`.execute(owner);
    expect(bought.rows).toEqual([]);

    // Arrivée : la cargaison est au stock d'Elaia, Olympe la montre comme telle, le rachat passe.
    await arrive(left.body.data.voyageId as string);
    expect(await stockOf(player.houseId, RELIC, ELAIA)).toBe(30);
    const landed = await usageOf(root, versionId);
    expect(landed.goods).toEqual([{ ...usage, quantity: 40, atSea: 0 }]);
    expect(landed.totals).toEqual(arrived);
    const done = await send(
      root,
      'admin.buyBackGood',
      { goodId: RELIC, versionId, expected: arrived },
      undefined,
      app,
    );
    expect(done.status).toBe(200);
    expect(await stockOf(player.houseId, RELIC)).toBe(0);
    expect(await stockOf(player.houseId, RELIC, ELAIA)).toBe(0);
    expect(await balanceOf({ houseId: player.houseId })).toBe(balance + 1600);

    // Plus rien du bien : la version qui le retire se programme, puis la programmation est annulée.
    expect(await schedule()).toMatchObject({ status: 200 });
    const { id } = await db
      .selectFrom('config.activations')
      .select('id')
      .where('version_id', '=', versionId)
      .executeTakeFirstOrThrow();
    expect(
      (await send(root, 'admin.cancelActivation', { activationId: id }, undefined, app)).status,
    ).toBe(200);
  });
});
