import { randomUUID } from 'node:crypto';
import { ensureInitialConfig, INITIAL_CONFIG, OLYMPE_RULES, type GameConfig } from '@oikos/config';
import { buybackPreviewSchema, type BuybackTotals } from '@oikos/contracts';
import { createDb, serviceRoleUrl } from '@oikos/db';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cancelLockedOrders, type OpenOrder } from '@oikos/operations';
import { createApp } from './app';
import { blockedBy, heldOpen, tracked, waitUntil } from './locks.integration-fixtures';
import { unlimited } from './rate-limit';
import type { ConfigSource } from './registry';
import { createTelemetry } from './telemetry';
import { farCloseClock, TEST_CONFIG, testVerifier } from './test-config';

// Suites de la relecture du rachat (#1110), contre Supabase local : prix lu dans la transaction, version qui retire
// le bien, nombre d'instructions et durée bornés. Le bien est propre à cette exécution ; ce qu'il en reste est racheté.
const DATABASE_URL =
  process.env['DATABASE_URL'] ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const db = createDb(serviceRoleUrl(DATABASE_URL));
const owner = createDb(DATABASE_URL);
const RELIC = `relic_${randomUUID().replace(/-/g, '').slice(0, 10)}`;
const [PRICE, LATER_PRICE] = [40, 55];
const SAME_CLOCK = { ...TEST_CONFIG.config, clock: farCloseClock(new Date()) };
const withRelic = (price: number): GameConfig => ({
  ...SAME_CLOCK,
  goods: [
    ...SAME_CLOCK.goods,
    { id: RELIC, tier: 'finished', referencePriceOboles: price, elasticity: 1 },
  ],
});
// Configuration chargée avant la transaction (`before`), et dans celle-ci (`within`) : chaque test choisit.
const loaded = { before: withRelic(PRICE), within: withRelic(PRICE) };
const loadConfig: ConfigSource = async (_at, executor) => ({
  ...TEST_CONFIG,
  config: executor ? loaded.within : loaded.before,
});
// Instructions envoyées par l'API, comptées (`statements`).
let statements = 0;
const counted = db.withPlugin({
  transformQuery: ({ node }) => {
    statements += 1;
    return node;
  },
  transformResult: async ({ result }) => result,
});
const app = createApp({
  db: counted,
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
const newUser = async (role?: 'super_admin' | 'game_designer', grantedBy?: string) => {
  const id = randomUUID();
  await sql`insert into auth.users (id, email) values (${id}, ${`${id}@example.test`})`.execute(
    owner,
  );
  if (role)
    await sql`insert into admin.roles (user_id, role, granted_by) values (${id}, ${role}, ${grantedBy ?? null})`.execute(
      owner,
    );
  return id;
};

const [world, city] = [randomUUID(), randomUUID()];
let root: string;
/** Publiée après la version en vigueur, sans le bien : le rachat se fait sous elle. */
let retiring: string;
beforeAll(async () => {
  await ensureInitialConfig(db, INITIAL_CONFIG);
  root = await newUser('super_admin');
  await sql`insert into game.worlds (id, slug, name) values (${world}, ${`g-${world.slice(0, 12)}`}, 'Rachat')`.execute(
    owner,
  );
  await sql`insert into game.cities (id, world_id, slug, name) values (${city}, ${world}, ${`g-${city.slice(0, 8)}`}, 'Agora')`.execute(
    owner,
  );
  const designer = await newUser('game_designer', root);
  const published = await send(`aal2:${designer}`, 'admin.publishConfig', { config: SAME_CLOCK });
  retiring = String(published.body.data?.['versionId']);
});
/** Totaux du rachat qu'Olympe montre, lus comme l'écran les lit ; `undefined` si le bien n'est plus détenu. */
const preview = async () => {
  const listing = await app.request('/api/admin/config/versions', {
    headers: { authorization: `Bearer aal2:${root}` },
  });
  const { buybacks } = ((await listing.json()) as { data: { buybacks: unknown[] } }).data;
  return buybacks.map((entry) => buybackPreviewSchema.parse(entry)).find((e) => e.goodId === RELIC)
    ?.totals;
};
/** Départ propre : ce qu'un test précédent laisse du bien est racheté. */
const clear = async () => {
  const left = await preview();
  if (left) expect((await buyBack(left)).status).toBe(200);
};
afterAll(async () => {
  Object.assign(loaded, { before: withRelic(PRICE), within: withRelic(PRICE) });
  await clear();
  await Promise.all([db.destroy(), owner.destroy()]);
});

const buyBack = (expected: BuybackTotals, versionId = retiring) =>
  send(`aal2:${root}`, 'admin.buyBackGood', { goodId: RELIC, versionId, expected });
/** Une maison de la cité de test, avec `units` du bien récoltées par le journal des stocks. */
const house = async (units: number) => {
  const user = await newUser();
  const created = await send(user, 'house.create', {
    cityId: city,
    name: `Maison ${randomUUID()
      .replace(/[^a-f]/g, '')
      .slice(0, 8)}`,
    blazon: { shape: 'hoplon', tincture: 'aegean', emblem: 'owl' },
    birth: { year: 1990, month: 1 },
  });
  const houseId = String(created.body.data?.['houseId']);
  const [{ id }] = (
    await sql<{ id: string }>`
      insert into game.inventories (world_id, house_id, city_id, good_id)
      values (${world}, ${houseId}, ${city}, ${RELIC}) returning id`.execute(db)
  ).rows as [{ id: string }];
  if (units > 0)
    await sql`insert into game.stock_ledger (world_id, good_id, quantity, from_system, to_inventory_id, kind)
      values (${world}, ${RELIC}, ${units}, 'production', ${id}, 'test.relic')`.execute(db);
  return { user, houseId, inventoryId: id };
};
const treasury = async (houseId: string) =>
  Number(
    (
      await sql<{ balance: string }>`
        select balance from game.accounts where house_id = ${houseId} and kind = 'house'`.execute(
        db,
      )
    ).rows[0]?.balance,
  );
const held = async () =>
  Number(
    (
      await sql<{ n: string }>`
        select coalesce(sum(quantity), 0) as n from game.inventories where good_id = ${RELIC}`.execute(
        db,
      )
    ).rows[0]?.n,
  );
const refused = (code: string) => ({
  status: code.endsWith('_NOT_FOUND') ? 404 : 409,
  body: { error: { code } },
});

describe('admin.buyBackGood : suites de la relecture (#1110)', () => {
  it('le prix est celui de la version en vigueur lue dans la transaction, pas de celle chargée avant', async () => {
    const { houseId } = await house(3);
    const before = await treasury(houseId);
    // Une clôture passée entre le chargement et la transaction a changé le prix de référence.
    Object.assign(loaded, { before: withRelic(PRICE), within: withRelic(LATER_PRICE) });
    const totals = { houses: 1, units: 3, cancelledOrders: 0, oboles: 3 * LATER_PRICE };
    expect(await buyBack(totals)).toMatchObject({
      status: 200,
      body: { data: { unitPriceOboles: LATER_PRICE } },
    });
    expect(await treasury(houseId)).toBe(before + 3 * LATER_PRICE);
    // Elle a retiré le bien : plus de prix de référence, rien n'est racheté.
    await house(2);
    Object.assign(loaded, { before: withRelic(PRICE), within: SAME_CLOCK });
    expect(
      await buyBack({ houses: 1, units: 2, cancelledOrders: 0, oboles: 2 * PRICE }),
    ).toMatchObject(refused('GOOD_NOT_FOUND'));
    expect(await held()).toBe(2);
    loaded.within = withRelic(PRICE);
  });

  it('seule une version à venir qui retire le bien l’ouvre au rachat : programmée et l’emportant, ou publiée après celle en vigueur', async () => {
    await clear();
    await house(2);
    const totals = { houses: 1, units: 2, cancelledOrders: 0, oboles: 2 * PRICE };
    const knowing = await send(`aal2:${root}`, 'admin.publishConfig', { config: withRelic(PRICE) });
    const keeps = String(knowing.body.data?.['versionId']);
    const active = await sql<{ id: string }>`select config.active_version_at(now()) as id`.execute(
      owner,
    );
    const inForce = active.rows[0]?.id ?? '';
    // Hors schéma, publiée après celle en vigueur et sans le bien : elle n'entrera jamais en vigueur, elle ne retire rien.
    const invalid = await sql<{ id: string }>`
      insert into config.versions (payload, note) values ('{"goods": []}', 'test.invalid') returning id`.execute(
      owner,
    );
    // Une version publiée après celle en vigueur mais qui garde le bien, la version en vigueur elle-même (le bien
    // lui est inconnu, mais elle n'est pas à venir), une version hors schéma, une version inconnue : refus.
    for (const versionId of [keeps, inForce, invalid.rows[0]?.id ?? '', randomUUID()])
      expect(await buyBack(totals, versionId)).toMatchObject(refused('GOOD_NOT_RETIRED'));
    expect(await held()).toBe(2);
    // Programmations posées en base, loin dans l'avenir, toutes annulées à la fin : la version en vigueur le reste.
    const due = new Date(Date.now() + 30 * 86_400_000).toISOString();
    const scheduled: string[] = [];
    const schedule = async (versionId: string) => {
      const row = await sql<{ id: string }>`
        insert into config.activations (version_id, activate_at, created_by)
        values (${versionId}, ${due}::timestamptz, ${root}) returning id`.execute(owner);
      scheduled.push(row.rows[0]?.id ?? '');
      return row.rows[0]?.id ?? '';
    };
    const cancel = (activationId: string) =>
      sql`insert into config.activation_cancellations (activation_id, cancelled_by)
        values (${activationId}, ${root}) on conflict do nothing`.execute(owner);
    try {
      // Annulée : plus de rachat sous elle.
      await cancel(await schedule(inForce));
      expect(await buyBack(totals, inForce)).toMatchObject(refused('GOOD_NOT_RETIRED'));
      // Suivie d'une autre programmation de la même clôture, elle est sans effet, comme l'écran la montre.
      await schedule(inForce);
      const later = await schedule(keeps);
      expect(await buyBack(totals, inForce)).toMatchObject(refused('GOOD_NOT_RETIRED'));
      // La suivante annulée, elle l'emporte de nouveau : le rachat passe sous elle.
      await cancel(later);
      expect(await buyBack(totals, inForce)).toMatchObject({ status: 200 });
    } finally {
      for (const activationId of scheduled) await cancel(activationId);
    }
    expect(await held()).toBe(0);
  });

  it('le nombre d’instructions ne dépend pas du nombre de maisons : les verrous d’agora sont tenus moins longtemps', async () => {
    const count = async (houses: number) => {
      for (let n = 0; n < houses; n++) {
        const { user } = await house(2);
        const order = { cityId: city, goodId: RELIC, side: 'buy', price: 3, quantity: 1 };
        expect((await send(user, 'market.placeOrder', order)).status).toBe(200);
      }
      const totals = {
        houses,
        units: 2 * houses,
        cancelledOrders: houses,
        oboles: 2 * houses * PRICE,
      };
      statements = 0;
      expect((await buyBack(totals)).status).toBe(200);
      return statements;
    };
    expect(await count(4)).toBe(await count(1));
  });

  // Point 1 : chaque garde de concurrence a son test, qui échoue sans elle. Une transaction tenue par le test arrête
  // l'une des deux commandes à un point connu, le temps que l'autre écrive.
  it('verrou d’agora : un ordre placé pendant que le rachat attend le fait refuser ; sans lui, le rachat ignorerait l’ordre', async () => {
    await house(3);
    const shown = await preview();
    if (!shown) throw new Error(`${RELIC} is not held`);
    const buyer = await house(0);
    // L'ordre prend le verrou d'agora, puis attend la trésorerie de sa maison, tenue par le test.
    const holder = await heldOpen(owner);
    await sql`select 1 from game.accounts where house_id = ${buyer.houseId} and kind = 'house' for update`.execute(
      holder.trx,
    );
    const order = { cityId: city, goodId: RELIC, side: 'buy', price: 5, quantity: 2 };
    const placing = send(buyer.user, 'market.placeOrder', order);
    expect(await waitUntil(async () => (await blockedBy(owner, holder.pid)).length === 1)).toBe(
      true,
    );
    const [placer = 0] = await blockedBy(owner, holder.pid);
    const buying = tracked(buyBack(shown));
    await waitUntil(async () => buying.settled || (await blockedBy(owner, placer)).length === 1);
    await holder.release();
    expect((await placing).status).toBe(200);
    expect(await buying.promise).toMatchObject(refused('BUYBACK_CHANGED'));
    const changed = { houses: shown.houses + 1, cancelledOrders: shown.cancelledOrders + 1 };
    expect(await preview()).toEqual({ ...shown, ...changed });
  });

  it('stocks verrouillés : une consommation validée entre la lecture et l’écriture attend le rachat, puis échoue', async () => {
    await clear();
    const { houseId, inventoryId } = await house(4);
    // Le rachat a lu et verrouillé les stocks ; il attend la trésorerie de la maison, tenue par le test.
    const holder = await heldOpen(owner);
    await sql`select 1 from game.accounts where house_id = ${houseId} and kind = 'house' for update`.execute(
      holder.trx,
    );
    const buying = buyBack({ houses: 1, units: 4, cancelledOrders: 0, oboles: 4 * PRICE });
    expect(await waitUntil(async () => (await blockedBy(owner, holder.pid)).length === 1)).toBe(
      true,
    );
    const [buyer = 0] = await blockedBy(owner, holder.pid);
    const consuming = tracked(
      sql`insert into game.stock_ledger (world_id, good_id, quantity, from_inventory_id, to_system, kind)
        values (${world}, ${RELIC}, 1, ${inventoryId}, 'consumption', 'test.consumption')`.execute(
        db,
      ),
    );
    await waitUntil(async () => consuming.settled || (await blockedBy(owner, buyer)).length === 1);
    await holder.release();
    expect(await buying).toMatchObject({ status: 200, body: { data: { totals: { units: 4 } } } });
    await expect(consuming.promise).rejects.toThrow();
    expect(await held()).toBe(0);
  });

  it('ordres verrouillés : une annulation validée entre la lecture et l’écriture attend le rachat, et ne trouve plus l’ordre', async () => {
    const { user, houseId, inventoryId } = await house(2);
    const order = { cityId: city, goodId: RELIC, side: 'buy', price: 3, quantity: 1 };
    const placed = await send(user, 'market.placeOrder', order);
    const orderId = String(placed.body.data?.['orderId']);
    const before = await treasury(houseId);
    // Le rachat a lu et verrouillé les ordres ; il attend les stocks, dont une ligne est tenue par le test.
    const holder = await heldOpen(owner);
    await sql`select 1 from game.inventories where id = ${inventoryId} for update`.execute(
      holder.trx,
    );
    const buying = buyBack({ houses: 1, units: 2, cancelledOrders: 1, oboles: 2 * PRICE });
    expect(await waitUntil(async () => (await blockedBy(owner, holder.pid)).length === 1)).toBe(
      true,
    );
    const [buyer = 0] = await blockedBy(owner, holder.pid);
    // Annulation comme `market.cancelOrder` (séquestre rendu), sans le verrou d'agora.
    const cancelling = tracked(
      db.transaction().execute(async (trx) => {
        const rows = await trx
          .selectFrom('game.orders')
          .select([
            'id',
            'world_id',
            'house_id',
            'city_id',
            'good_id',
            'side',
            'price',
            'remaining',
          ])
          .where('id', '=', orderId)
          .where('status', '=', 'open')
          .forUpdate()
          .execute();
        await cancelLockedOrders(
          trx,
          rows as OpenOrder[],
          () => undefined,
          (id) => ({ houseId: id }),
        );
        return rows.length;
      }),
    );
    await waitUntil(async () => cancelling.settled || (await blockedBy(owner, buyer)).length === 1);
    await holder.release();
    expect((await buying).status).toBe(200);
    expect(await cancelling.promise).toBe(0);
    // Séquestre rendu une seule fois, par le rachat ; stock racheté.
    expect(await treasury(houseId)).toBe(before + 3 + 2 * PRICE);
    expect(await held()).toBe(0);
  });

  it('une instruction bloquée est abandonnée au bout de dix secondes : rien n’est racheté, l’agora est rendue', async () => {
    const { houseId } = await house(4);
    const totals = { houses: 1, units: 4, cancelledOrders: 0, oboles: 4 * PRICE };
    // Une transaction tient la trésorerie de la maison : le rachat, qui tient déjà l'agora, l'attend.
    const holder = await heldOpen(owner);
    try {
      await sql`select 1 from game.accounts where house_id = ${houseId} and kind = 'house' for update`.execute(
        holder.trx,
      );
      const pending = buyBack(totals);
      expect(await waitUntil(async () => (await blockedBy(owner, holder.pid)).length === 1)).toBe(
        true,
      );
      const timeout = new Promise((resolve) => setTimeout(() => resolve('pending'), 15_000));
      expect(await Promise.race([pending, timeout])).toMatchObject({ status: 500 });
      // L'agora est libre : une autre maison du monde y place un ordre sans attendre la transaction.
      const other = await house(1);
      const order = { cityId: city, goodId: RELIC, side: 'sell', price: 90, quantity: 1 };
      expect((await send(other.user, 'market.placeOrder', order)).status).toBe(200);
      expect(await held()).toBe(5);
    } finally {
      await holder.release();
    }
  }, 40_000);
});

describe('admin.buyBackGood : double validation de la version qui retire le bien (#1455)', () => {
  const totals = { houses: 1, units: 2, cancelledOrders: 0, oboles: 2 * PRICE };
  const buyAs = async (user: string, versionId: string, on = app) => {
    const res = await on.request('/api/commands/admin.buyBackGood', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer aal2:${user}`,
        'Idempotency-Key': randomUUID(),
      },
      body: JSON.stringify({ goodId: RELIC, versionId, expected: totals }),
    });
    return { status: res.status, body: (await res.json()) as unknown };
  };
  const publish = async (user: string) =>
    String(
      (await send(`aal2:${user}`, 'admin.publishConfig', { config: SAME_CLOCK })).body.data?.[
        'versionId'
      ],
    );
  /** Programmation posée en base, loin dans l'avenir, et annulée aussitôt : elle ne compte que comme revue. */
  const reviewedBy = async (user: string, versionId: string) => {
    const due = new Date(Date.now() + 30 * 86_400_000).toISOString();
    const row = await sql<{ id: string }>`
      insert into config.activations (version_id, activate_at, created_by)
      values (${versionId}, ${due}::timestamptz, ${user}) returning id`.execute(owner);
    await sql`insert into config.activation_cancellations (activation_id, cancelled_by)
      values (${row.rows[0]?.id}, ${user})`.execute(owner);
  };

  it('la version du compte qui rachète ne compte que programmée par un autre compte ; celle d’un autre compte suffit', async () => {
    await clear();
    await house(2);
    const mine = await publish(root);
    expect(await buyAs(root, mine)).toMatchObject(refused('BUYBACK_REVIEW_REQUIRED'));
    // Programmée par lui-même : ce n'est pas une revue.
    await reviewedBy(root, mine);
    expect(await buyAs(root, mine)).toMatchObject(refused('BUYBACK_REVIEW_REQUIRED'));
    expect(await held()).toBe(2);
    // Programmée par un autre compte (même annulée ensuite), comme la revue de la programmation (15.2).
    await reviewedBy(await newUser('game_designer', root), mine);
    expect(await buyAs(root, mine)).toMatchObject({ status: 200 });
    expect(await held()).toBe(0);
    // Un autre super-administrateur rachète sous la version de `root`, que personne n'a programmée.
    await house(2);
    const peer = await newUser('super_admin', root);
    expect(await buyAs(peer, await publish(root))).toMatchObject({ status: 200 });
    expect(await held()).toBe(0);
  });

  it('monde de test tenu par une seule personne : sa version ne compte que si c’est la dernière publiée', async () => {
    await house(2);
    const alone = createApp({
      db,
      telemetry: createTelemetry(db),
      verifyToken: testVerifier,
      rateLimiter: unlimited,
      loadConfig,
      settings: { allowSelfReview: true },
    });
    const [first, second] = [await publish(root), await publish(root)];
    expect(await buyAs(root, first, alone)).toMatchObject(refused('BUYBACK_REVIEW_REQUIRED'));
    // Sans le réglage, même la dernière ne compte pas.
    expect(await buyAs(root, second)).toMatchObject(refused('BUYBACK_REVIEW_REQUIRED'));
    expect(await held()).toBe(2);
    expect(await buyAs(root, second, alone)).toMatchObject({ status: 200 });
    expect(await held()).toBe(0);
  });

  it(`publiée depuis plus de ${OLYMPE_RULES.buybackVersionDays} jours sans être programmée, la version ne rouvre plus le rachat`, async () => {
    const designer = await newUser('game_designer', root);
    // Versions posées en base, antidatées de part et d'autre de la limite, d'une minute.
    const aged = async (minutes: number) =>
      (
        await sql<{ id: string }>`
          insert into config.versions (payload, note, created_by, created_at)
          values (${JSON.stringify(SAME_CLOCK)}::jsonb, 'test.aged', ${designer},
                  now() - make_interval(days => ${OLYMPE_RULES.buybackVersionDays}::int, mins => ${minutes}::int))
          returning id`.execute(owner)
      ).rows[0]?.id ?? '';
    const [stale, fresh] = [await aged(1), await aged(-1)];
    await house(2);
    expect(await buyAs(root, stale)).toMatchObject(refused('GOOD_NOT_RETIRED'));
    expect(await held()).toBe(2);
    expect(await buyAs(root, fresh)).toMatchObject({ status: 200 });
    // Programmée pour une clôture à venir, et l'emportant, elle compte de nouveau, quel que soit son âge.
    await house(2);
    const due = new Date(Date.now() + 30 * 86_400_000).toISOString();
    const row = await sql<{ id: string }>`
      insert into config.activations (version_id, activate_at, created_by)
      values (${stale}, ${due}::timestamptz, ${designer}) returning id`.execute(owner);
    try {
      expect(await buyAs(root, stale)).toMatchObject({ status: 200 });
    } finally {
      await sql`insert into config.activation_cancellations (activation_id, cancelled_by)
        values (${row.rows[0]?.id}, ${designer})`.execute(owner);
    }
    expect(await held()).toBe(0);
  });
});
