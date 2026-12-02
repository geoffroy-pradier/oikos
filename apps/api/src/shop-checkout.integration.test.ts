import { randomBytes, randomUUID } from 'node:crypto';
import { createDb, serviceRoleUrl } from '@oikos/db';
import { createFakeProvider } from '@oikos/payments';
import { localTime } from '@oikos/sim';
import { sql } from 'kysely';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from './app';
import { unlimited } from './rate-limit';
import { createTelemetry } from './telemetry';
import { newAccount, TEST_CONFIG, testConfig, testVerifier } from './test-config';

// Ouverture d'une commande de la boutique (#751), contre Supabase local : réservée aux majeurs, au prix vu, une
// commande par clé d'idempotence, sans rien écrire au grand livre ni au journal des stocks.
const DATABASE_URL =
  process.env['DATABASE_URL'] ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const db = createDb(serviceRoleUrl(DATABASE_URL));
const owner = createDb(DATABASE_URL);
// Secret tiré à chaque exécution : aucun secret n'est versionné.
const payments = createFakeProvider({
  secret: randomBytes(32).toString('hex'),
  publicUrl: 'http://127.0.0.1:8787',
});
const deps = {
  db,
  telemetry: createTelemetry(db),
  verifyToken: testVerifier,
  loadConfig: testConfig,
};
const app = createApp({
  ...deps,
  rateLimiter: unlimited,
  settings: { allowSelfReview: false, payments },
});
const closed = createApp({ ...deps, rateLimiter: unlimited });
afterAll(() => Promise.all([db.destroy(), owner.destroy()]));

type Reply = {
  ok: boolean;
  data?: { orderId: string; checkoutUrl: string };
  error?: { code: string };
};
async function checkout(userId: string, input: unknown, key: string = randomUUID(), on = app) {
  const res = await on.request('/api/commands/shop.checkout', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'Idempotency-Key': key,
      authorization: `Bearer ${userId}`,
    },
    body: JSON.stringify(input),
  });
  return {
    status: res.status,
    replayed: res.headers.get('Idempotent-Replay'),
    json: (await res.json()) as Reply,
  };
}
const patron = { offerId: 'patron_month', priceCents: 499 };
/** Mois en cours au fuseau du jeu, et le mois qui le précède de `back` mois, `years` ans plus tôt. */
const today = localTime(new Date(), TEST_CONFIG.config.clock.timezone);
const monthsBefore = (years: number, back: number) => {
  const rank = (today.year - years) * 12 + (today.month - 1) - back;
  return { year: Math.floor(rank / 12), month: (rank % 12) + 1 };
};
/** Un compte et sa déclaration de naissance, posée par le propriétaire comme à la fondation. */
async function account(birth: { year: number; month: number } | null) {
  const user = await newAccount(owner);
  if (birth)
    await owner
      .insertInto('game.birth_declarations')
      .values({ user_id: user, birth_year: birth.year, birth_month: birth.month })
      .execute();
  return user;
}
const ordersOf = (user: string) =>
  owner.selectFrom('game.shop_orders').selectAll().where('user_id', '=', user).execute();
/** Grand livre et journal des stocks, tous mondes confondus. */
const books = async () =>
  (
    await sql<{ books: string }>`select (select count(*) from game.ledger_lines) || '/'
      || (select count(*) from game.stock_ledger) as books`.execute(owner)
  ).rows[0]?.books;

describe('shop.checkout (#751)', () => {
  it('ouvre une commande au prix vu, figée, et rend l’adresse de paiement ; rien au grand livre', async () => {
    const user = await account(monthsBefore(30, 0));
    const before = await books();
    const res = await checkout(user, patron);
    expect(res).toMatchObject({ status: 200, json: { ok: true } });
    const orderId = res.json.data?.orderId ?? '';
    expect(res.json.data?.checkoutUrl).toBe(
      `http://127.0.0.1:8787/api/payments/fake/checkout/${orderId}?amountCents=499`,
    );
    expect(await ordersOf(user)).toEqual([
      expect.objectContaining({
        id: orderId,
        offer_id: 'patron_month',
        price_cents: 499,
        grants: ['patron'],
        duration_days: 30,
        provider: 'fake',
        status: 'open',
        settled_at: null,
      }),
    ]);
    const events = await owner
      .selectFrom('game.domain_events')
      .select(['type', 'payload'])
      .where(sql<boolean>`payload->>'orderId' = ${orderId}`)
      .execute();
    expect(events).toEqual([
      { type: 'ShopOrderOpened', payload: { orderId, userId: user, ...patron } },
    ]);
    expect(await books()).toBe(before);
  });

  it('majeur le premier jour du mois qui suit ses 18 ans, pas avant (mois de naissance compté en entier)', async () => {
    const adult = await account(monthsBefore(18, 1));
    expect((await checkout(adult, patron)).json.ok).toBe(true);
    const minor = await account(monthsBefore(18, 0));
    expect(await checkout(minor, patron)).toMatchObject({
      status: 409,
      json: { error: { code: 'ADULTS_ONLY' } },
    });
    expect(await ordersOf(minor)).toEqual([]);
  });

  it('un compte sans déclaration (créé avant #750) reçoit ADULTS_ONLY, quelle que soit l’offre', async () => {
    const user = await account(null);
    for (const input of [patron, { offerId: 'unknown', priceCents: 1 }])
      expect((await checkout(user, input)).json.error?.code).toBe('ADULTS_ONLY');
    expect(await ordersOf(user)).toEqual([]);
  });

  it('refuse un prix changé, une offre inconnue, une boutique sans fournisseur ; rien n’est ouvert', async () => {
    const user = await account(monthsBefore(40, 3));
    for (const [input, code, on] of [
      [{ ...patron, priceCents: 498 }, 'PRICE_CHANGED', app],
      [{ ...patron, priceCents: 500 }, 'PRICE_CHANGED', app],
      [{ offerId: 'patron_year', priceCents: 499 }, 'OFFER_NOT_FOUND', app],
      [patron, 'SHOP_CLOSED', closed],
    ] as const)
      expect((await checkout(user, input, randomUUID(), on)).json.error?.code).toBe(code);
    expect(await ordersOf(user)).toEqual([]);
  });

  it('une clé d’idempotence n’ouvre qu’une commande, même sous des envois simultanés', async () => {
    const user = await account(monthsBefore(25, 0));
    const key = randomUUID();
    const replies = await Promise.all([1, 2, 3].map(() => checkout(user, patron, key)));
    const ids = new Set(replies.map((reply) => reply.json.data?.orderId));
    expect(ids.size).toBe(1);
    expect(replies.map((reply) => reply.replayed).sort()).toEqual(['false', 'true', 'true']);
    expect(await ordersOf(user)).toHaveLength(1);
    // Une autre clé ouvre une autre commande : un joueur peut abandonner une page de paiement.
    expect((await checkout(user, patron)).json.ok).toBe(true);
    expect(await ordersOf(user)).toHaveLength(2);
  });
});
