import { randomBytes, randomUUID } from 'node:crypto';
import { createDb, serviceRoleUrl } from '@oikos/db';
import { createFakeProvider, type PaymentNotice } from '@oikos/payments';
import { sql } from 'kysely';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from './app';
import { unlimited } from './rate-limit';
import { createTelemetry } from './telemetry';
import { newAccount, testConfig, testVerifier } from './test-config';

// Abonnement Mécène (#752), contre Supabase local : chaque avis de renouvellement prolonge le droit d'une période, une
// seule fois ; un échec n'accorde rien ; les périodes d'un même droit se suivent sans se recouvrir, même sous des avis
// simultanés ; une commande en échec que le fournisseur encaisse ensuite est payée.
const DATABASE_URL =
  process.env['DATABASE_URL'] ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const db = createDb(serviceRoleUrl(DATABASE_URL));
const owner = createDb(DATABASE_URL);
const payments = createFakeProvider({
  secret: randomBytes(32).toString('hex'),
  publicUrl: 'http://127.0.0.1:8787',
});
const app = createApp({
  db,
  telemetry: createTelemetry(db),
  verifyToken: testVerifier,
  rateLimiter: unlimited,
  loadConfig: testConfig,
  settings: { allowSelfReview: false, payments },
});
afterAll(() => Promise.all([db.destroy(), owner.destroy()]));
const DAY = 86_400_000;

/** Une commande de l'abonnement Mécène, pour un compte majeur nouveau ou donné. */
async function openOrder(given?: string) {
  const user = given ?? (await newAccount(owner));
  if (!given)
    await owner
      .insertInto('game.birth_declarations')
      .values({ user_id: user, birth_year: 1990, birth_month: 6 })
      .execute();
  const res = await app.request('/api/commands/shop.checkout', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'Idempotency-Key': randomUUID(),
      authorization: `Bearer ${user}`,
    },
    body: JSON.stringify({ offerId: 'patron_month', priceCents: 499 }),
  });
  return { user, orderId: ((await res.json()) as { data: { orderId: string } }).data.orderId };
}
const notice = (
  orderId: string,
  kind: PaymentNotice['kind'],
  overrides: Partial<PaymentNotice> = {},
): PaymentNotice => ({
  id: `evt_${randomUUID()}`,
  kind,
  orderId,
  amountCents: 499,
  currency: 'EUR',
  ...overrides,
});
async function send(sent: PaymentNotice) {
  const { body, signature } = payments.signNotice(sent, new Date());
  const res = await app.request('/api/payments/fake/notices', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'fake-payment-signature': signature },
    body,
  });
  return ((await res.json()) as { data: { outcome: string } }).data.outcome;
}
/** Périodes du droit d'un compte, en jours depuis le début de la première ; elles se suivent sans se recouvrir. */
async function periods(user: string) {
  const rows = await owner
    .selectFrom('game.entitlements')
    .select(['starts_at', 'ends_at'])
    .where('user_id', '=', user)
    .orderBy('starts_at')
    .execute();
  const origin = rows[0]?.starts_at.getTime() ?? 0;
  return rows.map(
    (row) =>
      `${(row.starts_at.getTime() - origin) / DAY}-${((row.ends_at?.getTime() ?? 0) - origin) / DAY}`,
  );
}
/**
 * Lance des avis pendant qu'une autre transaction bloque toute écriture d'un droit, puis la relâche quand `waiting`
 * d'entre eux attendent : leurs transactions lisent alors la fin du droit en même temps, sans le verrou de la base.
 */
async function together<T>(waiting: number, run: () => Promise<T>): Promise<T> {
  return owner.connection().execute(async (conn) => {
    await sql`begin`.execute(conn);
    await sql`lock table game.entitlements in share mode`.execute(conn);
    const result = run();
    for (let blocked = 0; blocked < waiting;) {
      await sql`select pg_sleep(0.01)`.execute(owner);
      blocked = Number(
        (
          await sql<{ n: string }>`select count(*) as n from pg_locks
            where relation = 'game.entitlements'::regclass and not granted`.execute(owner)
        ).rows[0]?.n,
      );
    }
    await sql`commit`.execute(conn);
    return result;
  });
}
const eventsOf = async (orderId: string) =>
  (
    await owner
      .selectFrom('game.domain_events')
      .select('type')
      .where(sql<boolean>`payload->>'orderId' = ${orderId}`)
      .orderBy('seq')
      .execute()
  ).map((event) => event.type);

describe('abonnement Mécène : renouvellements (#752)', () => {
  it('chaque avis de renouvellement prolonge le droit d’une période, une seule fois', async () => {
    const { user, orderId } = await openOrder();
    expect(await send(notice(orderId, 'payment.succeeded'))).toBe('applied');
    const first = notice(orderId, 'renewal.succeeded');
    expect(await send(first)).toBe('applied');
    expect(await send(first)).toBe('replayed');
    expect(await send(notice(orderId, 'renewal.succeeded'))).toBe('applied');
    expect(await periods(user)).toEqual(['0-30', '30-60', '60-90']);
    expect(await eventsOf(orderId)).toEqual([
      'ShopOrderOpened',
      'ShopOrderSettled',
      'EntitlementGranted',
      'EntitlementGranted',
      'EntitlementGranted',
    ]);
    const renewals = await owner
      .selectFrom('game.entitlements as e')
      .innerJoin('game.payment_notices as n', 'n.id', 'e.notice_id')
      .select('n.notice_id')
      .where('e.order_id', '=', orderId)
      .execute();
    expect(renewals.map((row) => row.notice_id)).toContain(first.id);
  });

  it('un renouvellement en échec n’accorde rien ; un nouvel essai réussi prolonge encore', async () => {
    const { user, orderId } = await openOrder();
    await send(notice(orderId, 'payment.succeeded'));
    expect(await send(notice(orderId, 'renewal.failed'))).toBe('applied');
    expect(await periods(user)).toEqual(['0-30']);
    expect((await eventsOf(orderId)).at(-1)).toBe('SubscriptionRenewalFailed');
    expect(await send(notice(orderId, 'renewal.succeeded'))).toBe('applied');
    expect(await periods(user)).toEqual(['0-30', '30-60']);
  });

  it('ignore le renouvellement d’une commande ouverte, en échec, résiliée, ou d’un autre montant', async () => {
    const open = await openOrder();
    expect(await send(notice(open.orderId, 'renewal.succeeded'))).toBe('ignored');
    const failed = await openOrder();
    await send(notice(failed.orderId, 'payment.failed'));
    expect(await send(notice(failed.orderId, 'renewal.succeeded'))).toBe('ignored');
    const { user, orderId } = await openOrder();
    await send(notice(orderId, 'payment.succeeded'));
    expect(await send(notice(orderId, 'renewal.succeeded', { amountCents: 1 }))).toBe('ignored');
    await db
      .updateTable('game.shop_orders')
      .set({ cancelled_at: new Date() })
      .where('id', '=', orderId)
      .execute();
    expect(await send(notice(orderId, 'renewal.succeeded'))).toBe('ignored');
    expect(await send(notice(orderId, 'renewal.failed'))).toBe('ignored');
    expect(await periods(user)).toEqual(['0-30']);
    for (const other of [open.user, failed.user]) expect(await periods(other)).toEqual([]);
  });

  it('une commande en échec que le fournisseur encaisse ensuite est payée, une fois', async () => {
    const { user, orderId } = await openOrder();
    expect(await send(notice(orderId, 'payment.failed'))).toBe('applied');
    expect(await send(notice(orderId, 'payment.succeeded'))).toBe('applied');
    expect(await send(notice(orderId, 'payment.succeeded'))).toBe('ignored');
    expect(await send(notice(orderId, 'payment.failed'))).toBe('ignored');
    const order = await owner
      .selectFrom('game.shop_orders')
      .select('status')
      .where('id', '=', orderId)
      .executeTakeFirstOrThrow();
    expect(order.status).toBe('paid');
    expect(await periods(user)).toEqual(['0-30']);
  });

  it('deux commandes payées en même temps, puis des renouvellements simultanés : des périodes qui se suivent', async () => {
    const { user, orderId } = await openOrder();
    // La première en échec : la seconde s'ouvre à côté au lieu de la reprendre (#1317), et le fournisseur encaisse
    // ensuite les deux en même temps (#752).
    expect(await send(notice(orderId, 'payment.failed'))).toBe('applied');
    const second = await openOrder(user);
    const paid = await together(2, () =>
      Promise.all([orderId, second.orderId].map((id) => send(notice(id, 'payment.succeeded')))),
    );
    expect(paid).toEqual(['applied', 'applied']);
    expect(await periods(user)).toEqual(['0-30', '30-60']);
    const renewed = await together(2, () =>
      Promise.all(
        [orderId, orderId, second.orderId, second.orderId].map((id) =>
          send(notice(id, 'renewal.succeeded')),
        ),
      ),
    );
    expect(renewed).toEqual(['applied', 'applied', 'applied', 'applied']);
    expect(await periods(user)).toEqual(['0-30', '30-60', '60-90', '90-120', '120-150', '150-180']);
  });
});
