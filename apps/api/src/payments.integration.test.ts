import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { createDb, serviceRoleUrl } from '@oikos/db';
import { createFakeProvider, FAKE_PAGE_TEXTS, type PaymentNotice } from '@oikos/payments';
import { sql } from 'kysely';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from './app';
import { unlimited } from './rate-limit';
import { createTelemetry } from './telemetry';
import { newAccount, testConfig, testVerifier } from './test-config';

// Avis du fournisseur de paiement (#751, ADR 0015), contre Supabase local : signature vérifiée, droit accordé une seule
// fois même si l'avis est rejoué, en même temps ou non, avis mal signé refusé et compté pour la Vigie.
const DATABASE_URL =
  process.env['DATABASE_URL'] ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const db = createDb(serviceRoleUrl(DATABASE_URL));
const owner = createDb(DATABASE_URL);
// Secret tiré à chaque exécution : aucun secret n'est versionné.
const secret = randomBytes(32).toString('hex');
const payments = createFakeProvider({ secret, publicUrl: 'http://127.0.0.1:8787' });
const telemetry = createTelemetry(db);
const deps = {
  db,
  telemetry,
  verifyToken: testVerifier,
  rateLimiter: unlimited,
  loadConfig: testConfig,
};
const app = createApp({ ...deps, settings: { allowSelfReview: false, payments } });
afterAll(() => Promise.all([db.destroy(), owner.destroy()]));

/** Un compte majeur, et une commande de l'abonnement Mécène ouverte par `shop.checkout`. */
async function openOrder() {
  const user = await newAccount(owner);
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
  const { data } = (await res.json()) as { data: { orderId: string; checkoutUrl: string } };
  return { user, orderId: data.orderId, page: new URL(data.checkoutUrl) };
}
const paid = (orderId: string, overrides: Partial<PaymentNotice> = {}): PaymentNotice => ({
  id: `evt_${randomUUID()}`,
  kind: 'payment.succeeded',
  orderId,
  amountCents: 499,
  currency: 'EUR',
  ...overrides,
});
async function deliver(body: string, signature: string | undefined, provider = 'fake') {
  const res = await app.request(`/api/payments/${provider}/notices`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(signature && { 'fake-payment-signature': signature }),
    },
    body,
  });
  return {
    status: res.status,
    json: (await res.json()) as { data?: { outcome: string }; error?: { code: string } },
  };
}
const send = (notice: PaymentNotice) => {
  const { body, signature } = payments.signNotice(notice, new Date());
  return deliver(body, signature);
};
const orderOf = (id: string) =>
  owner
    .selectFrom('game.shop_orders')
    .select(['status', 'settled_at'])
    .where('id', '=', id)
    .executeTakeFirstOrThrow();
const entitlementsOf = (user: string) =>
  owner.selectFrom('game.entitlements').selectAll().where('user_id', '=', user).execute();
const noticesOf = (orderId: string) =>
  owner
    .selectFrom('game.payment_notices')
    .select(['outcome'])
    .where('order_id', '=', orderId)
    .execute();
/** Grand livre, journal des stocks, soldes et stocks, tous mondes confondus. */
const books = async () =>
  (
    await sql<{ books: string }>`select (select count(*) from game.ledger_lines) || '/'
      || (select count(*) from game.stock_ledger) || '/' || (select coalesce(sum(balance), 0) from game.accounts)
      || '/' || (select coalesce(sum(quantity), 0) from game.inventories) as books`.execute(owner)
  ).rows[0]?.books;
const badSignatures = async () =>
  Number(
    (
      await sql<{ n: string | null }>`select sum(count)::text as n from telemetry.api_refusals
        where kind = 'payment_notice' and reason = 'bad_signature'`.execute(owner)
    ).rows[0]?.n ?? 0,
  );

describe('avis du fournisseur de paiement (#751)', () => {
  it('un avis payé règle la commande et accorde ses droits pour la durée vendue ; rien au grand livre', async () => {
    const { user, orderId } = await openOrder();
    const before = await books();
    expect(await send(paid(orderId))).toEqual({
      status: 200,
      json: { ok: true, data: { outcome: 'applied' } },
    });
    const order = await orderOf(orderId);
    expect(order.status).toBe('paid');
    const [right, ...others] = await entitlementsOf(user);
    expect(others).toEqual([]);
    expect(right).toMatchObject({
      entitlement: 'patron',
      order_id: orderId,
      starts_at: order.settled_at,
    });
    expect((right?.ends_at?.getTime() ?? 0) - (right?.starts_at.getTime() ?? 0)).toBe(
      30 * 86_400_000,
    );
    const events = await owner
      .selectFrom('game.domain_events')
      .select(['type', 'command_id'])
      .where(sql<boolean>`payload->>'orderId' = ${orderId}`)
      .orderBy('seq')
      .execute();
    expect(events.map((event) => event.type)).toEqual([
      'ShopOrderOpened',
      'ShopOrderSettled',
      'EntitlementGranted',
    ]);
    expect(await books()).toBe(before);
    // Dans une autre transaction, la commande payée n'accorde plus rien, même au service (refus avant l'unicité).
    const late = db
      .insertInto('game.entitlements')
      .values({
        user_id: user,
        entitlement: 'patron',
        order_id: orderId,
        ends_at: sql<Date>`now() + interval '30 days'`,
      })
      .execute();
    await expect(late).rejects.toMatchObject({
      code: '23514',
      constraint: 'entitlements_from_paid_order',
    });
  });

  it('rejoué, ou suivi d’un autre avis, il n’accorde rien de plus', async () => {
    const { user, orderId } = await openOrder();
    const notice = paid(orderId);
    expect((await send(notice)).json.data?.outcome).toBe('applied');
    expect((await send(notice)).json.data?.outcome).toBe('replayed');
    expect((await send(paid(orderId))).json.data?.outcome).toBe('ignored');
    expect((await send(paid(orderId, { kind: 'payment.failed' }))).json.data?.outcome).toBe(
      'ignored',
    );
    expect((await orderOf(orderId)).status).toBe('paid');
    expect(await entitlementsOf(user)).toHaveLength(1);
    expect((await noticesOf(orderId)).map((n) => n.outcome).sort()).toEqual([
      'applied',
      'ignored',
      'ignored',
    ]);
  });

  it('sous des avis simultanés, le même rejoué ou plusieurs différents, un seul droit', async () => {
    const { user, orderId } = await openOrder();
    const notice = paid(orderId);
    const same = await Promise.all([1, 2, 3, 4].map(() => send(notice)));
    expect(same.map((reply) => reply.json.data?.outcome).sort()).toEqual([
      'applied',
      'replayed',
      'replayed',
      'replayed',
    ]);
    const other = await openOrder();
    const distinct = await Promise.all([1, 2, 3, 4].map(() => send(paid(other.orderId))));
    expect(distinct.map((reply) => reply.json.data?.outcome).sort()).toEqual([
      'applied',
      'ignored',
      'ignored',
      'ignored',
    ]);
    expect(await entitlementsOf(user)).toHaveLength(1);
    expect(await entitlementsOf(other.user)).toHaveLength(1);
  });

  it('un avis d’échec règle la commande sans droit ; un montant différent ou une commande inconnue ne règlent rien', async () => {
    const failed = await openOrder();
    expect((await send(paid(failed.orderId, { kind: 'payment.failed' }))).json.data?.outcome).toBe(
      'applied',
    );
    // Un second échec ne change rien ; un paiement encaissé ensuite est testé avec l'abonnement (#752).
    expect((await send(paid(failed.orderId, { kind: 'payment.failed' }))).json.data?.outcome).toBe(
      'ignored',
    );
    expect((await orderOf(failed.orderId)).status).toBe('failed');
    expect(await entitlementsOf(failed.user)).toEqual([]);
    const cheaper = await openOrder();
    expect((await send(paid(cheaper.orderId, { amountCents: 1 }))).json.data?.outcome).toBe(
      'ignored',
    );
    expect((await orderOf(cheaper.orderId)).status).toBe('open');
    expect(await entitlementsOf(cheaper.user)).toEqual([]);
    expect((await send(paid(randomUUID()))).json.data?.outcome).toBe('ignored');
  });

  it('refuse un avis mal signé, sans rien écrire, et le compte pour la Vigie', async () => {
    const { user, orderId } = await openOrder();
    const before = await badSignatures();
    const notice = paid(orderId);
    const { body, signature } = payments.signNotice(notice, new Date());
    const stale = payments.signNotice(notice, new Date(Date.now() - 301_000));
    const forger = createFakeProvider({ secret: `${secret}0`, publicUrl: 'http://127.0.0.1:8787' });
    for (const [raw, sig] of [
      [JSON.stringify({ ...notice, amountCents: 1 }), signature],
      [body, undefined],
      [body, 't=1,v1=00'],
      [stale.body, stale.signature],
      [body, forger.signNotice(notice, new Date()).signature],
    ] as const)
      expect(await deliver(raw, sig)).toMatchObject({
        status: 400,
        json: { error: { code: 'BAD_SIGNATURE' } },
      });
    await telemetry.flush();
    expect(await badSignatures()).toBe(before + 5);
    expect((await orderOf(orderId)).status).toBe('open');
    expect(await entitlementsOf(user)).toEqual([]);
    expect(await noticesOf(orderId)).toEqual([]);
    // Signé mais illisible : refusé aussi, sans être compté comme une signature fausse.
    const unreadable = JSON.stringify({ ...notice, currency: 'USD' });
    const seconds = Math.floor(Date.now() / 1000);
    const sig = `t=${seconds},v1=${createHmac('sha256', secret).update(`${seconds}.${unreadable}`).digest('hex')}`;
    expect((await deliver(unreadable, sig)).json.error?.code).toBe('MALFORMED_NOTICE');
    await telemetry.flush();
    expect(await badSignatures()).toBe(before + 5);
  });

  it('sans fournisseur, ou pour un autre fournisseur, la route n’existe pas', async () => {
    const { orderId } = await openOrder();
    const { body, signature } = payments.signNotice(paid(orderId), new Date());
    expect((await deliver(body, signature, 'stripe')).status).toBe(404);
    const closed = createApp(deps);
    const res = await closed.request('/api/payments/fake/notices', {
      method: 'POST',
      headers: { 'fake-payment-signature': signature },
      body,
    });
    expect(res.status).toBe(404);
    expect((await orderOf(orderId)).status).toBe('open');
  });

  it('la page factice montre le montant, puis paie ou refuse par un avis signé', async () => {
    const { user, orderId, page } = await openOrder();
    const at = `${page.pathname}${page.search}`;
    expect(page.pathname).toBe(`/api/payments/fake/checkout/${orderId}`);
    const shown = await app.request(at, { headers: { 'accept-language': 'en-GB' } });
    expect(shown.status).toBe(200);
    expect(await shown.text()).toContain('€4.99');
    const pay = async (outcome: string, amountCents = '499', path = page.pathname) => {
      const body = new URLSearchParams({ outcome, amountCents });
      return (await app.request(path, { method: 'POST', body })).text();
    };
    expect(await pay('succeeded')).toContain(FAKE_PAGE_TEXTS.fr.paid);
    expect((await orderOf(orderId)).status).toBe('paid');
    expect(await pay('succeeded')).toContain(FAKE_PAGE_TEXTS.fr.error);
    expect(await entitlementsOf(user)).toHaveLength(1);
    // Un montant changé dans le formulaire ne paie pas la commande ; un refus la règle en échec.
    const other = await openOrder();
    expect(await pay('succeeded', '1', other.page.pathname)).toContain(FAKE_PAGE_TEXTS.fr.error);
    expect(await pay('failed', '499', other.page.pathname)).toContain(FAKE_PAGE_TEXTS.fr.failed);
    expect((await orderOf(other.orderId)).status).toBe('failed');
    expect(await entitlementsOf(other.user)).toEqual([]);
    for (const bad of ['/api/payments/fake/checkout/not-an-id?amountCents=499', page.pathname])
      expect((await app.request(bad)).status).toBe(404);
    expect((await createApp(deps).request(at)).status).toBe(404);
  });
});
