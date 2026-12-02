import { randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import { afterAll, describe, expect, it } from 'vitest';
import {
  balanceOf,
  db,
  ELAIA,
  eventsOf,
  give,
  GRANT,
  KALLISTE,
  newPlayer,
  owner,
  send,
} from './property.integration-fixtures';
import { createApp } from './app';
import { unlimited } from './rate-limit';
import { createTelemetry } from './telemetry';
import { TEST_CONFIG, testVerifier } from './test-config';
import { WORLD } from './voyage.integration-fixtures';

// Marché au prix affiché des marchands PNJ (#744), contre Supabase local. Chaque test pose son escale à Kallistè, dans le
// monde des joueurs, par le propriétaire et hors des gardes de planification (la clôture n'y est pas jouée).
afterAll(() => Promise.all([db.destroy(), owner.destroy()]));
const FAUCET = 'faucet_merchant_purchases';
const SINK = 'sink_merchant_sales';
const codeOf = (reply: { body: { error?: { code: string } } }) => reply.body.error?.code;
type Offer = { goodId: string; side: 'buy' | 'sell'; quantity: number; price: number };
/** Attend qu'une transaction attende le verrou consultatif `key`, et lui seul (#1151). */
async function waitingOn(key: string) {
  for (let tries = 0; tries < 300; tries += 1) {
    const { rows } = await sql<{ n: number }>`select count(*)::int as n
      from pg_locks, hashtextextended(${key}, 0) as k
      where locktype = 'advisory' and not granted
        and classid::bigint = (k >> 32) & 4294967295 and objid::bigint = k & 4294967295`.execute(
      owner,
    );
    if ((rows[0]?.n ?? 0) > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`Nobody waited for ${key}`);
}

/** Une escale de `from` à `to` (en heures depuis maintenant) et ses offres ; rend leurs identifiants dans l'ordre. */
async function visit(
  offers: Offer[],
  from = -1,
  to = 24,
  cityId: string = KALLISTE,
  worldId = WORLD,
) {
  return owner.transaction().execute(async (trx) => {
    await sql`set local session_replication_role = replica`.execute(trx);
    const { rows } = await sql<{
      id: string;
    }>`insert into game.merchant_visits (world_id, model, city_id, planned_day,
        start_day, end_day, starts_at, ends_at, seed)
      values (${worldId}, ${`m${randomUUID().replace(/-/g, '').slice(0, 20)}`}, ${cityId}, 0, 1, 2,
        now() + make_interval(hours => ${from}), now() + make_interval(hours => ${to}), repeat('ab', 32))
      returning id`.execute(trx);
    const visitId = rows[0]?.id ?? '';
    const offerIds: string[] = [];
    for (const o of offers) {
      const row = await sql<{
        id: string;
      }>`insert into game.merchant_offers (world_id, visit_id, good_id, side,
          quantity, price_oboles) values (${worldId}, ${visitId}, ${o.goodId}, ${o.side}, ${o.quantity}, ${o.price})
        returning id`.execute(trx);
      offerIds.push(row.rows[0]?.id ?? '');
    }
    return { visitId, offerIds };
  });
}
const trade = (
  user: string,
  offerId: string,
  quantity: number,
  expectedPriceOboles: number,
  key?: string,
) => send(user, 'merchant.trade', { offerId, quantity, expectedPriceOboles }, key);
const stockOf = async (houseId: string, goodId: string, cityId: string = KALLISTE) =>
  Number(
    (
      await sql<{ quantity: string }>`select quantity from game.inventories
        where house_id = ${houseId} and city_id = ${cityId} and good_id = ${goodId}`.execute(db)
    ).rows[0]?.quantity ?? 0,
  );
const servedOf = async (offerId: string) =>
  Number(
    (
      await sql<{ n: string }>`select coalesce(sum(quantity), 0) as n from game.stock_ledger
        where merchant_offer_id = ${offerId}`.execute(db)
    ).rows[0]?.n,
  );

describe('merchant.trade', () => {
  it('le marchand achète : le robinet paie, le bien part à l’export ; il vend : le puits encaisse, le bien entre ; rejouable', async () => {
    const player = await newPlayer(KALLISTE);
    await give(player.houseId, 'olive_oil', 40);
    const { visitId, offerIds } = await visit([
      { goodId: 'olive_oil', side: 'buy', quantity: 50, price: 31 },
      { goodId: 'tin', side: 'sell', quantity: 20, price: 52 },
    ]);
    const [oil, tin] = offerIds as [string, string];
    const [faucet, sink] = [await balanceOf(FAUCET), await balanceOf(SINK)];
    const key = randomUUID();
    const sold = await trade(player.user, oil, 30, 31, key);
    const expected = {
      offerId: oil,
      visitId,
      cityId: KALLISTE,
      goodId: 'olive_oil',
      side: 'buy',
      quantity: 30,
    };
    expect(sold).toMatchObject({
      status: 200,
      body: { data: { ...expected, priceOboles: 31, oboles: 930, remaining: 20 } },
    });
    // Rejeu de la même clé : même réponse, rien de plus.
    expect(await trade(player.user, oil, 30, 31, key)).toEqual(sold);
    const bought = await trade(player.user, tin, 7, 52);
    expect(bought.body.data).toMatchObject({ side: 'sell', oboles: 364, remaining: 13 });
    // Conservation : la maison gagne ce que le robinet crée et perd ce que le puits détruit ; ses unités, l'inverse.
    expect([
      await balanceOf(player.houseId),
      await balanceOf(FAUCET),
      await balanceOf(SINK),
      await stockOf(player.houseId, 'olive_oil'),
      await stockOf(player.houseId, 'tin'),
    ]).toEqual([GRANT + 930 - 364, faucet - 930, sink + 364, 10, 7]);
    const moved = await sql<{
      moved: string;
    }>`select string_agg(coalesce(s.from_system, 'house') || '>'
        || coalesce(s.to_system, 'house') || ':' || s.quantity, ' ' order by s.quantity) as moved
      from game.stock_ledger s where s.merchant_offer_id in (${oil}, ${tin})`.execute(db);
    expect(moved.rows).toEqual([{ moved: 'merchant_import>house:7 house>merchant_export:30' }]);
    const [first, second] = await eventsOf(player.houseId, 'MerchantTrade');
    expect(first).toEqual({ ...expected, houseId: player.houseId, priceOboles: 31, oboles: 930 });
    expect(second).toMatchObject({
      offerId: tin,
      goodId: 'tin',
      side: 'sell',
      quantity: 7,
      oboles: 364,
    });
  });

  it('hors escale, prix changé, au-delà du reste, sans fonds ni stock libre : refusé, rien ne bouge', async () => {
    const player = await newPlayer(KALLISTE);
    await give(player.houseId, 'olive_oil', 10);
    await give(player.houseId, 'wine', 50, ELAIA);
    const { offerIds } = await visit([
      { goodId: 'olive_oil', side: 'buy', quantity: 50, price: 30 },
      { goodId: 'tin', side: 'sell', quantity: 500, price: 40 },
      { goodId: 'wine', side: 'buy', quantity: 50, price: 36 },
    ]);
    const [oil, tin, wine] = offerIds as [string, string, string];
    const one = async (goodId: string, ...when: [number, number, string?, string?]) =>
      (await visit([{ goodId, side: 'sell', quantity: 5, price: 30 }], ...when)).offerIds[0] ?? '';
    // Une offre d'un autre monde n'existe pas pour la maison.
    const elsewhere = randomUUID();
    const far = await sql<{ id: string }>`with w as (insert into game.worlds (id, slug, name)
        values (${elsewhere}, ${`m-${elsewhere.slice(0, 12)}`}, 'Ailleurs') returning id)
      insert into game.cities (world_id, slug, name) select id, 'kalliste', 'Kallistè' from w returning id`.execute(
      owner,
    );
    const [gone, later, retired, foreign] = [
      await one('tin', -48, -1),
      await one('tin', 1, 48),
      await one('unobtainium', -1, 24),
      await one('tin', -1, 24, far.rows[0]?.id, elsewhere),
    ];
    // Un prix affiché que la planification n'admettrait pas : prix × quantité passe 2^53 (#1151).
    const [huge] = (
      await visit([{ goodId: 'tin', side: 'sell', quantity: 1_000_000, price: 10_000_000_000 }])
    ).offerIds;
    const sale = { cityId: KALLISTE, goodId: 'olive_oil', side: 'sell', price: 999, quantity: 4 };
    expect((await send(player.user, 'market.placeOrder', sale)).status).toBe(200);
    const before = [await balanceOf(player.houseId), await stockOf(player.houseId, 'olive_oil')];
    for (const [offerId, quantity, price, code] of [
      [gone, 1, 30, 'MERCHANT_NOT_IN_PORT'],
      [later, 1, 30, 'MERCHANT_NOT_IN_PORT'],
      [retired, 1, 30, 'OFFER_NOT_FOUND'],
      [randomUUID(), 1, 30, 'OFFER_NOT_FOUND'],
      [foreign, 1, 30, 'OFFER_NOT_FOUND'],
      [oil, 1, 31, 'PRICE_CHANGED'],
      [oil, 51, 30, 'OFFER_EXHAUSTED'],
      [huge, 1_000_000, 10_000_000_000, 'AMOUNT_TOO_LARGE'],
      // 10 huiles, dont 4 réservées par l'ordre de vente : 6 libres.
      [oil, 7, 30, 'INSUFFICIENT_STOCK'],
      [oil, 11, 30, 'INSUFFICIENT_STOCK'],
      // Le vin est à Elaia, pas dans la cité de l'escale.
      [wine, 1, 36, 'INSUFFICIENT_STOCK'],
      [tin, Math.floor(GRANT / 40) + 1, 40, 'INSUFFICIENT_FUNDS'],
    ] as const)
      expect([
        offerId,
        code,
        codeOf(await trade(player.user, offerId ?? '', quantity, price)),
      ]).toEqual([offerId, code, code]);
    expect([await balanceOf(player.houseId), await stockOf(player.houseId, 'olive_oil')]).toEqual(
      before,
    );
    expect(await servedOf(oil)).toBe(0);
    expect(await eventsOf(player.houseId, 'MerchantTrade')).toEqual([]);
    // Six libres : servies, et l'offre garde son reste.
    expect((await trade(player.user, oil, 6, 30)).body.data).toMatchObject({ remaining: 44 });
  });

  it('sous concurrence, l’offre ne sert jamais plus que sa quantité', async () => {
    const players = await Promise.all(Array.from({ length: 6 }, () => newPlayer(KALLISTE)));
    await Promise.all(players.map((player) => give(player.houseId, 'olive_oil', 10)));
    const [oil] = (await visit([{ goodId: 'olive_oil', side: 'buy', quantity: 10, price: 30 }]))
      .offerIds as [string];
    const replies = await Promise.all(players.map((player) => trade(player.user, oil, 3, 30)));
    const codes = replies.map((reply) => (reply.status === 200 ? 'ok' : codeOf(reply))).sort();
    expect(codes).toEqual([...Array<string>(3).fill('OFFER_EXHAUSTED'), 'ok', 'ok', 'ok']);
    expect(await servedOf(oil)).toBe(9);
  });

  it('la base refuse seule un mouvement qui dépasserait le reste, même entre deux transactions concurrentes', async () => {
    const player = await newPlayer(KALLISTE);
    await give(player.houseId, 'olive_oil', 10);
    const [oil] = (await visit([{ goodId: 'olive_oil', side: 'buy', quantity: 5, price: 30 }]))
      .offerIds as [string];
    // Une vente au marchand écrite à la main, sous le rôle de service, sans le verrou d'agora de la commande.
    const write = (trx: typeof db, quantity: number) =>
      sql`with entry as (insert into game.ledger_entries (world_id, kind) values (${WORLD}, 'merchant.trade') returning id),
        lines as (insert into game.ledger_lines (entry_id, account_id, amount)
          select entry.id, a.id, case when a.kind = 'house' then ${30 * quantity}::bigint else ${-30 * quantity}::bigint end
          from entry, game.accounts a where a.house_id = ${player.houseId} or (a.world_id = ${WORLD} and a.system_key = ${FAUCET}))
        insert into game.stock_ledger (world_id, good_id, quantity, from_inventory_id, to_system, kind, ledger_entry_id, merchant_offer_id)
        select ${WORLD}, 'olive_oil', ${quantity}, i.id, 'merchant_export', 'merchant.trade', entry.id, ${oil}
        from entry, game.inventories i where i.house_id = ${player.houseId} and i.city_id = ${KALLISTE} and i.good_id = 'olive_oil'`.execute(
        trx,
      );
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    let first = Promise.resolve();
    const written = new Promise<void>((resolve) => {
      first = db.transaction().execute(async (trx) => {
        await write(trx, 5);
        resolve();
        await gate;
      });
    });
    await written;
    const second = db.transaction().execute((trx) => write(trx, 1));
    // La seconde attend le verrou de l'offre que tient la première.
    await waitingOn(`merchant_offer:${oil}`);
    release();
    await first;
    await expect(second).rejects.toThrow('a merchant offer serves at most its quantity');
    expect(await servedOf(oil)).toBe(5);
  });

  it('un compte suspendu pendant qu’il attend l’agora : relu sous ce verrou, il n’échange rien (#528, #1151)', async () => {
    const player = await newPlayer(KALLISTE);
    await give(player.houseId, 'olive_oil', 10);
    const [oil] = (await visit([{ goodId: 'olive_oil', side: 'buy', quantity: 50, price: 30 }]))
      .offerIds as [string];
    const author = randomUUID();
    await sql`insert into auth.users (id, email) values (${author}, ${`${author}@example.test`})`.execute(
      owner,
    );
    const agora = owner.startTransaction().execute();
    const held = await agora;
    await sql`select pg_advisory_xact_lock(hashtextextended(${`market:${WORLD}`}, 0))`.execute(
      held,
    );
    const reply = trade(player.user, oil, 5, 30);
    try {
      await waitingOn(`market:${WORLD}`);
      await sql`insert into admin.sanctions (user_id, kind, starts_at, ends_at, reason, author_id)
        values (${player.user}, 'suspension', now(), now() + interval '1 hour', 'Essai', ${author})`.execute(
        owner,
      );
    } finally {
      await held.commit().execute();
    }
    expect(codeOf(await reply)).toBe('SUSPENDED');
    expect(await servedOf(oil)).toBe(0);
    expect(await stockOf(player.houseId, 'olive_oil')).toBe(10);
  });

  it('le bien est lu dans la configuration en vigueur à l’instant de la transaction, pas au chargement (#1151)', async () => {
    const player = await newPlayer(KALLISTE);
    await give(player.houseId, 'olive_oil', 10);
    const [oil] = (await visit([{ goodId: 'olive_oil', side: 'buy', quantity: 50, price: 30 }]))
      .offerIds as [string];
    // Une clôture passée entre le chargement et la transaction a rendu, ou retiré, l'huile.
    const switched = (inTransaction: boolean) =>
      createApp({
        db,
        telemetry: createTelemetry(db),
        verifyToken: testVerifier,
        rateLimiter: unlimited,
        loadConfig: async (_at, executor) => {
          const known = (executor !== undefined) === inTransaction;
          const goods = TEST_CONFIG.config.goods.filter((g) => known || g.id !== 'olive_oil');
          return { ...TEST_CONFIG, config: { ...TEST_CONFIG.config, goods } };
        },
      });
    const via = (inTransaction: boolean) =>
      send(
        player.user,
        'merchant.trade',
        { offerId: oil, quantity: 1, expectedPriceOboles: 30 },
        undefined,
        switched(inTransaction),
      );
    expect(codeOf(await via(false))).toBe('OFFER_NOT_FOUND');
    expect((await via(true)).body.data).toMatchObject({ quantity: 1, remaining: 49 });
  });
});
