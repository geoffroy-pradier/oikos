import { randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from './app';
import {
  db,
  gameValues,
  newCity,
  newHouse,
  owner,
  payments,
  readAs,
  send,
} from './cosmetics.integration-fixtures';
import { unlimited } from './rate-limit';
import { createTelemetry } from './telemetry';
import { newAccount, TEST_CONFIG, testVerifier } from './test-config';

// Ouverture d'un don à la cité (#753), contre Supabase local : montant libre dans les bornes, réservé aux majeurs, un
// ornement réservé dans la cité du donateur, invisible tant que le don n'est pas payé, sans aucun effet de jeu.
afterAll(() => Promise.all([db.destroy(), owner.destroy()]));

let cityId = '';
beforeAll(async () => {
  ({ cityId } = await newCity());
});
const donate = (user: string, input: unknown) =>
  send<{ orderId: string; checkoutUrl: string }>(user, 'shop.donate', input);
const statue = { amountCents: 2_500, ornament: 'statue', signed: true };
const ordersOf = (user: string) =>
  owner.selectFrom('game.shop_orders').selectAll().where('user_id', '=', user).execute();
const ornamentsOf = (orderId: string) =>
  owner.selectFrom('game.city_ornaments').selectAll().where('order_id', '=', orderId).execute();

describe('shop.donate (#753)', () => {
  it('ouvre un don au montant choisi et réserve l’ornement, invisible avant le paiement ; aucun effet de jeu', async () => {
    const alice = await newHouse(cityId, 'Alcmeonides');
    const bob = await newHouse(cityId, 'Philaides');
    const before = await gameValues();
    const res = await donate(alice.user, statue);
    expect(res).toMatchObject({ status: 200, body: { ok: true } });
    const orderId = res.body.data?.orderId ?? '';
    expect(res.body.data?.checkoutUrl).toBe(
      `http://127.0.0.1:8787/api/payments/fake/checkout/${orderId}?amountCents=2500`,
    );
    expect(await ordersOf(alice.user)).toEqual([
      expect.objectContaining({
        id: orderId,
        offer_id: 'city_donation',
        price_cents: 2_500,
        grants: [],
        duration_days: null,
        status: 'open',
      }),
    ]);
    expect(await ornamentsOf(orderId)).toEqual([
      expect.objectContaining({
        city_id: cityId,
        ornament: 'statue',
        signed_by: alice.houseId,
        placed_at: null,
      }),
    ]);
    const events = await sql<{
      type: string;
      payload: unknown;
    }>`select type, payload from game.domain_events
      where payload->>'orderId' = ${orderId}`.execute(owner);
    expect(events.rows).toEqual([
      {
        type: 'ShopOrderOpened',
        payload: { orderId, userId: alice.user, offerId: 'city_donation', priceCents: 2_500 },
      },
    ]);
    expect(await readAs(bob.user, 'select id from public.city_ornaments')).toEqual([]);
    expect(await gameValues()).toBe(before);
  });

  it('montant libre entre les bornes de la configuration, bornes comprises ; hors bornes, rien n’est ouvert', async () => {
    const { user } = await newHouse(cityId, 'Bacchiades');
    const { minCents, maxCents } = TEST_CONFIG.config.shop?.donation ?? {
      minCents: 0,
      maxCents: 0,
    };
    for (const amountCents of [minCents - 1, maxCents + 1])
      expect(await donate(user, { ...statue, amountCents })).toMatchObject({
        status: 409,
        body: { error: { code: 'AMOUNT_OUT_OF_BOUNDS' } },
      });
    for (const amountCents of [0, 24.99, '2500', 100_001])
      expect((await donate(user, { ...statue, amountCents })).body.error?.code).toBe(
        'VALIDATION_FAILED',
      );
    for (const input of [
      { ...statue, ornament: 'colossus' },
      { amountCents: 2_500, ornament: 'stele' },
    ])
      expect((await donate(user, input)).body.error?.code).toBe('VALIDATION_FAILED');
    expect(await ordersOf(user)).toEqual([]);
    for (const amountCents of [minCents, maxCents])
      expect((await donate(user, { ...statue, amountCents, signed: false })).body.ok).toBe(true);
    expect((await ordersOf(user)).map((order) => order.price_cents).sort((a, b) => a - b)).toEqual([
      minCents,
      maxCents,
    ]);
  });

  it('chaque clé ouvre un don ; la même clé rejouée rend le même', async () => {
    const { user } = await newHouse(cityId, 'Eumolpides');
    const key = randomUUID();
    const first = await send(user, 'shop.donate', statue, key);
    expect(await send(user, 'shop.donate', statue, key)).toEqual(first);
    await donate(user, statue);
    expect(await ordersOf(user)).toHaveLength(2);
  });

  it('refuse un mineur, un compte sans maison, une boutique fermée et un don fermé', async () => {
    const thisYear = new Date().getUTCFullYear();
    const minor = await newAccount(owner);
    const blazon = { shape: 'hoplon', tincture: 'aegean', emblem: 'owl' };
    const birth = { year: thisYear - 16, month: 1 };
    const founded = await send(minor, 'house.create', {
      cityId,
      name: 'Gephyraioi',
      blazon,
      birth,
    });
    expect(founded.body.ok).toBe(true);
    expect((await donate(minor, statue)).body.error?.code).toBe('ADULTS_ONLY');
    const homeless = await newAccount(owner);
    await owner
      .insertInto('game.birth_declarations')
      .values({ user_id: homeless, birth_year: 1980, birth_month: 1 })
      .execute();
    expect(await donate(homeless, statue)).toMatchObject({
      status: 404,
      body: { error: { code: 'HOUSE_NOT_FOUND' } },
    });
    const { user } = await newHouse(cityId, 'Kerykes');
    const deps = {
      db,
      telemetry: createTelemetry(db),
      verifyToken: testVerifier,
      rateLimiter: unlimited,
    };
    const shop = TEST_CONFIG.config.shop ?? { patronAiQuotaBps: 10_000, offers: [] };
    const { patronAiQuotaBps, offers } = shop;
    const closedDonation = {
      ...TEST_CONFIG,
      config: { ...TEST_CONFIG.config, shop: { patronAiQuotaBps, offers } },
    };
    for (const [app, code] of [
      [createApp({ ...deps, loadConfig: async () => TEST_CONFIG }), 'SHOP_CLOSED'],
      [
        createApp({
          ...deps,
          loadConfig: async () => closedDonation,
          settings: { allowSelfReview: false, payments },
        }),
        'DONATION_CLOSED',
      ],
    ] as const) {
      const res = await app.request('/api/commands/shop.donate', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'Idempotency-Key': randomUUID(),
          authorization: `Bearer ${user}`,
        },
        body: JSON.stringify(statue),
      });
      expect(((await res.json()) as { error?: { code: string } }).error?.code).toBe(code);
    }
    for (const account of [minor, homeless, user]) expect(await ordersOf(account)).toEqual([]);
  });
});
