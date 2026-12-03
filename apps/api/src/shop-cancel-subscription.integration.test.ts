import { randomBytes, randomUUID } from 'node:crypto';
import { createDb, serviceRoleUrl } from '@oikos/db';
import { createFakeProvider, type PaymentNotice } from '@oikos/payments';
import { sql } from 'kysely';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from './app';
import { unlimited } from './rate-limit';
import { createTelemetry } from './telemetry';
import { newAccount, testConfig, testVerifier } from './test-config';

// Résiliation de l'abonnement Mécène (#752), contre Supabase local : effective en fin de période, une fois, portée chez
// le fournisseur dans la même transaction, et ordonnée avec les avis de renouvellement de la même commande.
const DATABASE_URL =
  process.env['DATABASE_URL'] ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const db = createDb(serviceRoleUrl(DATABASE_URL));
const owner = createDb(DATABASE_URL);
const payments = createFakeProvider({
  secret: randomBytes(32).toString('hex'),
  publicUrl: 'http://127.0.0.1:8787',
});
const deps = {
  db,
  telemetry: createTelemetry(db),
  verifyToken: testVerifier,
  rateLimiter: unlimited,
  loadConfig: testConfig,
};
const app = createApp({ ...deps, settings: { allowSelfReview: false, payments } });
afterAll(() => Promise.all([db.destroy(), owner.destroy()]));

async function command(
  user: string,
  name: string,
  input: unknown,
  key: string = randomUUID(),
  on = app,
) {
  const res = await on.request(`/api/commands/${name}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'Idempotency-Key': key,
      authorization: `Bearer ${user}`,
    },
    body: JSON.stringify(input),
  });
  type Reply = { data?: { orderId?: string; endsAt?: string | null }; error?: { code: string } };
  return { status: res.status, json: (await res.json()) as Reply };
}
const cancel = (user: string, key?: string, on?: typeof app) =>
  command(user, 'shop.cancelSubscription', {}, key, on);
async function send(orderId: string, kind: PaymentNotice['kind']) {
  const { body, signature } = payments.signNotice(
    { id: `evt_${randomUUID()}`, kind, orderId, amountCents: 499, currency: 'EUR' },
    new Date(),
  );
  const res = await app.request('/api/payments/fake/notices', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'fake-payment-signature': signature },
    body,
  });
  return ((await res.json()) as { data: { outcome: string } }).data.outcome;
}
/** Un compte majeur et une commande de l'abonnement Mécène, réglée ou non. */
async function subscribe(kind: PaymentNotice['kind'] | null, given?: string) {
  const user = given ?? (await newAccount(owner));
  if (!given)
    await owner
      .insertInto('game.birth_declarations')
      .values({ user_id: user, birth_year: 1990, birth_month: 6 })
      .execute();
  const opened = await command(user, 'shop.checkout', { offerId: 'patron_month', priceCents: 499 });
  const orderId = opened.json.data?.orderId ?? '';
  if (kind) await send(orderId, kind);
  return { user, orderId };
}
const ordersOf = (user: string) =>
  owner
    .selectFrom('game.shop_orders')
    .select(['id', 'cancelled_at'])
    .where('user_id', '=', user)
    .orderBy('id')
    .execute();
const rightEnd = async (user: string) =>
  (
    await sql<{ end: Date | null }>`select max(ends_at) as end from game.entitlements
      where user_id = ${user} and entitlement = 'patron'`.execute(owner)
  ).rows[0]?.end?.toISOString() ?? null;
const rights = async (user: string) =>
  Number(
    (
      await sql<{
        n: string;
      }>`select count(*) as n from game.entitlements where user_id = ${user}`.execute(owner)
    ).rows[0]?.n,
  );

describe('shop.cancelSubscription (#752)', () => {
  it('résilie en fin de période : le droit court, plus aucun renouvellement ; une fois par clé', async () => {
    const { user, orderId } = await subscribe('payment.succeeded');
    const key = randomUUID();
    const done = await cancel(user, key);
    expect(done).toEqual({
      status: 200,
      json: { ok: true, data: { endsAt: await rightEnd(user) } },
    });
    expect(done.json.data?.endsAt).not.toBeNull();
    expect((await ordersOf(user))[0]?.cancelled_at).not.toBeNull();
    expect(await cancel(user, key)).toEqual(done);
    expect((await cancel(user)).json.error?.code).toBe('NO_SUBSCRIPTION');
    expect(await send(orderId, 'renewal.succeeded')).toBe('ignored');
    expect(await rights(user)).toBe(1);
    const events = await owner
      .selectFrom('game.domain_events')
      .select(['type', 'payload'])
      .where('type', '=', 'SubscriptionCancelled')
      .where(sql<boolean>`payload->>'orderId' = ${orderId}`)
      .execute();
    expect(events.map((event) => event.payload)).toEqual([
      { orderId, userId: user, endsAt: done.json.data?.endsAt },
    ]);
  });

  it('résilie tous les abonnements du compte, et ceux-là seuls', async () => {
    // Deux abonnements payés et non résiliés : le premier, en échec, est encaissé après la souscription du second, qu'un
    // abonnement en cours aurait refusée (#1317).
    const { user, orderId: late } = await subscribe('payment.failed');
    await subscribe('payment.succeeded', user);
    expect(await send(late, 'payment.succeeded')).toBe('applied');
    const other = await subscribe('payment.succeeded');
    const done = await cancel(user);
    expect(done.json.data?.endsAt).toBe(await rightEnd(user));
    expect(
      Date.parse(done.json.data?.endsAt ?? '') - Date.parse((await rightEnd(other.user)) ?? ''),
    ).toBeGreaterThan(29 * 86_400_000);
    expect((await ordersOf(user)).every((order) => order.cancelled_at !== null)).toBe(true);
    expect((await ordersOf(other.user))[0]?.cancelled_at).toBeNull();
  });

  it('refuse sans abonnement payé : aucun, ouvert ou en échec ; sans fournisseur, la boutique est fermée', async () => {
    const open = await subscribe(null);
    const failed = await subscribe('payment.failed');
    for (const user of [await newAccount(owner), open.user, failed.user])
      expect(await cancel(user)).toMatchObject({
        status: 409,
        json: { error: { code: 'NO_SUBSCRIPTION' } },
      });
    const paid = await subscribe('payment.succeeded');
    const closed = createApp(deps);
    expect((await cancel(paid.user, undefined, closed)).json.error?.code).toBe('SHOP_CLOSED');
    expect((await ordersOf(paid.user))[0]?.cancelled_at).toBeNull();
  });

  it('un refus du fournisseur annule toute la résiliation', async () => {
    const { user } = await subscribe('payment.succeeded');
    const refusing = createApp({
      ...deps,
      settings: {
        allowSelfReview: false,
        payments: { ...payments, cancelSubscription: () => Promise.reject(new Error('down')) },
      },
    });
    expect((await cancel(user, undefined, refusing)).status).toBe(500);
    expect((await ordersOf(user))[0]?.cancelled_at).toBeNull();
    expect((await cancel(user)).status).toBe(200);
  });

  it('en même temps qu’un renouvellement ou qu’une autre résiliation : un ordre, et une seule résiliation', async () => {
    const { user, orderId } = await subscribe('payment.succeeded');
    const [renewal, first, second] = await Promise.all([
      send(orderId, 'renewal.succeeded'),
      cancel(user),
      cancel(user),
    ]);
    expect([first.json.error?.code, second.json.error?.code].sort()).toEqual([
      'NO_SUBSCRIPTION',
      undefined,
    ]);
    expect(await rights(user)).toBe(renewal === 'applied' ? 2 : 1);
    expect((first.json.data ?? second.json.data)?.endsAt).toBe(await rightEnd(user));
  });
});
