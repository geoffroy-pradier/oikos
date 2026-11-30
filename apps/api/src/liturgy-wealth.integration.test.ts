import { randomUUID } from 'node:crypto';
import { createConfigLoader, ensureInitialConfig, INITIAL_CONFIG } from '@oikos/config';
import type { GameConfig } from '@oikos/config';
import * as engine from '@oikos/engine';
import { dailyCloseAt, gameDayAt, liturgyDue, seasonOfGameDay } from '@oikos/sim';
import { sql } from 'kysely';
import { afterAll, expect, it } from 'vitest';
import { db, fund, give, newPlayer, owner, send } from './property.integration-fixtures';
import { TEST_CONFIG } from './test-config';

// Fortune d'assiette et prix observé (#1093, relecture du domaine D12), par les vraies commandes et les vraies étapes :
// deux complices échangent une unité de blé à un prix aberrant, qui fixe le prix observé du blé. La fortune d'une maison
// tierce (au prix de référence) n'en bouge pas, ni sa fortune liquide, qui seule fait sa désignation et son dû de
// liturgie ; un stock énorme sans trésorerie ne fait pas désigner. Un monde à lui : aucune autre maison, aucune clôture
// d'un autre test.
afterAll(() => Promise.all([db.destroy(), owner.destroy()]));
const clock = TEST_CONFIG.config.clock;
type Rules = NonNullable<GameConfig['liturgies']>;
/** Lundi de l'avant-dernière saison : un jour passé, première clôture de sa saison. */
const MONDAY = 4 + 7 * (seasonOfGameDay(gameDayAt(new Date(), clock), clock.seasonDays) - 2);

it('un échange d’une unité ne change ni la fortune ni la désignation d’un tiers ; un stock énorme sans trésorerie ne fait pas désigner', async () => {
  await ensureInitialConfig(db, INITIAL_CONFIG);
  const inForce = await createConfigLoader(db).at(new Date());
  const wheat = inForce.config.goods.find((good) => good.id === 'wheat');
  const reference = BigInt(wheat?.referencePriceOboles ?? 0);
  expect(reference).toBeGreaterThan(0n);
  const [world, city] = [randomUUID(), randomUUID()];
  await sql`insert into game.worlds (id, slug, name)
    values (${world}, ${`f-${world.slice(0, 12)}`}, 'Assiette')`.execute(owner);
  await sql`insert into game.cities (id, world_id, slug, name)
    values (${city}, ${world}, 'kalliste', 'Kallistè')`.execute(owner);
  // La victime, sous le plancher ; une maison riche en monnaie, désignée ; deux complices ; un accapareur, riche en blé.
  const [victim, rich, a, b, hoarder] = [
    await newPlayer(city),
    await newPlayer(city),
    await newPlayer(city),
    await newPlayer(city),
    await newPlayer(city),
  ];
  await Promise.all([fund(victim.houseId, 10_000), fund(rich.houseId, 50_000)]);
  await give(victim.houseId, 'wheat', 10_000, city);
  await give(rich.houseId, 'wheat', 100_000, city);
  await give(hoarder.houseId, 'wheat', 1_000_000, city);
  await give(a.houseId, 'wheat', 2, city);
  const trade = async (price: number) => {
    const order = { cityId: city, goodId: 'wheat', price, quantity: 1 };
    expect((await send(a.user, 'market.placeOrder', { ...order, side: 'sell' })).status).toBe(200);
    expect((await send(b.user, 'market.placeOrder', { ...order, side: 'buy' })).status).toBe(200);
    await db.transaction().execute(async (trx) => {
      const context = { trx, worldId: world, scheduledAt: new Date(), config: TEST_CONFIG.config };
      await engine.priceCandlesStep.run(context as never);
      await engine.observedPricesStep.run(context as never);
    });
    const { rows } = await sql<{ price: string }>`select price::text from game.observed_prices
      where city_id = ${city} and good_id = 'wheat'`.execute(db);
    return BigInt(rows[0]?.price ?? -1);
  };
  const wealthOf = async (houseId: string) => {
    const { rows } = await sql<{ wealth: string; treasury: string; liquid: string }>`select
      w.wealth::text, w.treasury::text, l.liquid::text from game.house_wealth(${world}) w
      join game.house_liquid_wealth(${world}) l using (house_id) where house_id = ${houseId}`.execute(
      db,
    );
    const [row] = rows;
    return {
      wealth: BigInt(row?.wealth ?? -1),
      treasury: BigInt(row?.treasury ?? -1),
      liquid: BigInt(row?.liquid ?? -1),
    };
  };

  // Un échange honnête au prix de référence, puis l'échange d'une unité à 2 000 oboles : le prix observé s'envole.
  expect(await trade(Number(reference))).toBe(reference);
  const [honest, honestRich] = [await wealthOf(victim.houseId), await wealthOf(rich.houseId)];
  expect(honest.wealth).toBe(honest.treasury + 10_000n * reference);
  expect(honest.liquid).toBe(honest.treasury);
  const hoarding = await wealthOf(hoarder.houseId);
  expect(hoarding.wealth).toBeGreaterThan(honestRich.wealth);
  expect(await trade(2_000)).toBeGreaterThan(100n * reference);
  expect(await wealthOf(victim.houseId)).toEqual(honest);
  expect(await wealthOf(rich.houseId)).toEqual(honestRich);

  // Clôture du lundi, plancher juste au-dessus de la fortune liquide de la victime : seule la maison riche en monnaie
  // est désignée, pour un dû tiré de sa fortune liquide ; ni la victime, ni l'accapareur, plus riche qu'elle en fortune.
  const liturgies: Rules = {
    ...(TEST_CONFIG.config.liturgies as Rules),
    housesPerCity: 10,
    wealthFloor: Number(honest.liquid + 1n),
    dueShareBps: 4_500,
    minDue: 1,
    maxDue: Number.MAX_SAFE_INTEGER,
  };
  const loaded = { ...inForce, config: { ...TEST_CONFIG.config, liturgies } };
  await sql`insert into game.daily_closes (world_id, game_day, close_at, config_version_id)
    values (${world}, ${MONDAY - 1}, ${dailyCloseAt(MONDAY - 1, clock)}, ${inForce.id})`.execute(
    owner,
  );
  const closed = await engine.runDailyClose(db, {
    worldId: world,
    gameDay: MONDAY,
    closeAt: dailyCloseAt(MONDAY, clock),
    config: { at: async () => loaded },
    steps: [engine.liturgyAssignment],
    now: new Date(),
  });
  expect(closed).toMatchObject({ status: 'done', summary: { liturgyAssignment: { assigned: 1 } } });
  const { rows } = await sql<{ house_id: string; due: string }>`select house_id, due::text
    from game.liturgies where world_id = ${world}`.execute(db);
  const due = liturgyDue(honestRich.liquid, liturgies).toString();
  expect(rows).toEqual([{ house_id: rich.houseId, due }]);
});
