import { randomBytes, randomUUID } from 'node:crypto';
import { createDb, serviceRoleUrl } from '@oikos/db';
import { createFakeProvider, type PaymentNotice } from '@oikos/payments';
import { localTime } from '@oikos/sim';
import { sql } from 'kysely';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from './app';
import { blockedBy, heldOpen, waitUntil } from './locks.integration-fixtures';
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
    // Une autre clé reprend la commande encore ouverte (#1317) : une page abandonnée se rouvre, sans seconde commande.
    const again = await checkout(user, patron);
    expect(again.json).toEqual({ ok: true, data: replies[0]?.json.data });
    expect(await ordersOf(user)).toHaveLength(1);
  });
});

/** Avis signé du fournisseur sur une commande, remis à la route d'avis ; rend son issue. */
async function notify(orderId: string, amountCents: number, kind: PaymentNotice['kind']) {
  const notice: PaymentNotice = {
    id: `evt_${randomUUID()}`,
    kind,
    orderId,
    amountCents,
    currency: 'EUR',
  };
  const { body, signature } = payments.signNotice(notice, new Date());
  const res = await app.request('/api/payments/fake/notices', {
    method: 'POST',
    headers: { 'content-type': 'application/json', [payments.signatureHeader]: signature },
    body,
  });
  return ((await res.json()) as { data?: { outcome: string } }).data?.outcome;
}
/** Ouvre une commande et la paie ; rend son identifiant. */
async function buy(user: string, input: { offerId: string; priceCents: number }) {
  const orderId = (await checkout(user, input)).json.data?.orderId ?? '';
  expect(await notify(orderId, input.priceCents, 'payment.succeeded')).toBe('applied');
  return orderId;
}
const star = { offerId: 'blazon_star', priceCents: 300 };
const gilded = { offerId: 'frame_gilded', priceCents: 200 };
const openedEvents = async (orderIds: string[]) =>
  (
    await owner
      .selectFrom('game.domain_events')
      .select('type')
      .where('type', '=', 'ShopOrderOpened')
      .where(sql<boolean>`payload->>'orderId' = any(${orderIds}::text[])`)
      .execute()
  ).length;
/** Attentes de verrou non accordées : sur les commandes de la boutique, ou consultatives (verrou du compte). */
const waiting = async () =>
  Number(
    (
      await sql<{ n: string }>`select count(*) as n from pg_locks where not granted
        and (relation = 'game.shop_orders'::regclass or locktype in ('advisory', 'tuple', 'transactionid'))`.execute(
        owner,
      )
    ).rows[0]?.n,
  );

describe('shop.checkout : droit déjà possédé et double souscription (#1317)', () => {
  it('refuse un cosmétique dont le droit sans fin court (ALREADY_OWNED) ; ni un autre compte ni un autre droit', async () => {
    const [alice, bob] = [await account(monthsBefore(30, 0)), await account(monthsBefore(30, 0))];
    const paid = await buy(alice, star);
    expect(await checkout(alice, star)).toMatchObject({
      status: 409,
      json: { ok: false, error: { code: 'ALREADY_OWNED' } },
    });
    expect(await ordersOf(alice)).toHaveLength(1);
    // Le droit d'Alice ne ferme ni un autre cosmétique pour elle, ni ce cosmétique pour Bob.
    expect((await checkout(alice, gilded)).json.ok).toBe(true);
    expect((await checkout(bob, star)).json.ok).toBe(true);
    // Remboursé, le droit est retiré : le cosmétique se rachète, par une commande nouvelle.
    expect(await notify(paid, 300, 'payment.refunded')).toBe('applied');
    const again = await checkout(alice, star);
    expect(again.json.ok).toBe(true);
    expect(again.json.data?.orderId).not.toBe(paid);
  });

  it('reprend la commande ouverte de la même offre ; en échec ou à un prix changé, une nouvelle s’ouvre', async () => {
    const user = await account(monthsBefore(30, 0));
    const first = await checkout(user, gilded);
    const resumed = await checkout(user, gilded);
    expect(resumed).toMatchObject({ status: 200, replayed: 'false' });
    expect(resumed.json).toEqual(first.json);
    const firstId = first.json.data?.orderId ?? '';
    expect(await openedEvents([firstId])).toBe(1);
    // En échec, la commande n'est pas reprise : le joueur réessaie par une commande nouvelle.
    expect(await notify(firstId, 200, 'payment.failed')).toBe('applied');
    const retried = (await checkout(user, gilded)).json.data?.orderId ?? '';
    expect(retried).not.toBe(firstId);
    // Prix changé depuis : la commande ouverte à l'ancien prix n'est pas reprise, le joueur paie le prix vu.
    const shop = TEST_CONFIG.config.shop;
    if (!shop) throw new Error('The test configuration has no shop');
    const repriced = createApp({
      ...deps,
      loadConfig: async () => ({
        ...TEST_CONFIG,
        config: {
          ...TEST_CONFIG.config,
          shop: {
            ...shop,
            offers: shop.offers.map((offer) =>
              offer.id === gilded.offerId ? { ...offer, priceCents: 250 } : offer,
            ),
          },
        },
      }),
      rateLimiter: unlimited,
      settings: { allowSelfReview: false, payments },
    });
    const dearer = await checkout(user, { ...gilded, priceCents: 250 }, randomUUID(), repriced);
    expect(dearer.json.data?.orderId).not.toBe(retried);
    expect((await ordersOf(user)).map((order) => [order.status, order.price_cents]).sort()).toEqual(
      [
        ['failed', 200],
        ['open', 200],
        ['open', 250],
      ],
    );
  });

  it('refuse une souscription tant qu’un abonnement payé et non résilié court ; résilié ou remboursé, elle se rouvre', async () => {
    const user = await account(monthsBefore(30, 0));
    const first = await buy(user, patron);
    expect(await checkout(user, patron)).toMatchObject({
      status: 409,
      json: { ok: false, error: { code: 'ALREADY_SUBSCRIBED' } },
    });
    // L'abonnement ne ferme pas l'achat d'un cosmétique.
    expect((await checkout(user, star)).json.ok).toBe(true);
    const cancelled = await app.request('/api/commands/shop.cancelSubscription', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'Idempotency-Key': randomUUID(),
        authorization: `Bearer ${user}`,
      },
      body: '{}',
    });
    expect(cancelled.status).toBe(200);
    // Résilié, il court jusqu'à la fin de sa période ; une souscription nouvelle prend la suite (#752).
    const second = await buy(user, patron);
    expect(second).not.toBe(first);
    expect((await checkout(user, patron)).json.error?.code).toBe('ALREADY_SUBSCRIBED');
    // Remboursé, un abonnement finit aussitôt : il ne ferme plus la souscription.
    const other = await account(monthsBefore(30, 0));
    const refunded = await buy(other, patron);
    expect(await notify(refunded, 499, 'payment.refunded')).toBe('applied');
    expect((await checkout(other, patron)).json.ok).toBe(true);
  });

  it('un abonnement payé et non résilié dont la période est finie sans renouvellement ne ferme plus la souscription', async () => {
    const user = await account(monthsBefore(30, 0));
    const first = await buy(user, patron);
    expect((await checkout(user, patron)).json.error?.code).toBe('ALREADY_SUBSCRIBED');
    // Période passée, garde coupée le temps de l'écriture : le renouvellement n'est jamais venu.
    await owner.transaction().execute(async (trx) => {
      await sql`alter table game.entitlements disable trigger entitlements_guard`.execute(trx);
      await sql`update game.entitlements set starts_at = now() - interval '40 days',
        ends_at = now() - interval '10 days' where order_id = ${first}`.execute(trx);
      await sql`alter table game.entitlements enable trigger entitlements_guard`.execute(trx);
    });
    const order = await owner
      .selectFrom('game.shop_orders')
      .select(['status', 'cancelled_at'])
      .where('id', '=', first)
      .executeTakeFirstOrThrow();
    expect(order).toEqual({ status: 'paid', cancelled_at: null });
    const again = await checkout(user, patron);
    expect(again.json.ok).toBe(true);
    expect(again.json.data?.orderId).not.toBe(first);
  });

  it('sous le verrou du compte, des achats simultanés du même cosmétique sous des clés différentes n’ouvrent qu’une commande', async () => {
    const user = await account(monthsBefore(30, 0));
    // Les commandes de la boutique bloquées : sans le verrou du compte, chaque achat relirait l'absence de commande
    // pendant l'attente, puis en ouvrirait une.
    const held = await heldOpen(owner);
    await sql`lock table game.shop_orders in exclusive mode`.execute(held.trx);
    const replies = Promise.all([1, 2, 3].map(() => checkout(user, star)));
    expect(await waitUntil(async () => (await waiting()) >= 3)).toBe(true);
    await held.release();
    const done = await replies;
    expect(done.map((reply) => reply.status)).toEqual([200, 200, 200]);
    const ids = [...new Set(done.map((reply) => reply.json.data?.orderId ?? ''))];
    expect(ids).toHaveLength(1);
    expect(await ordersOf(user)).toHaveLength(1);
    expect(await openedEvents(ids)).toBe(1);
  });

  it('un avis qui paie la commande ouverte en même temps passe d’abord : l’achat simultané est refusé', async () => {
    for (const [input, code] of [
      [star, 'ALREADY_OWNED'],
      [patron, 'ALREADY_SUBSCRIBED'],
    ] as const) {
      const user = await account(monthsBefore(30, 0));
      const orderId = (await checkout(user, input)).json.data?.orderId ?? '';
      // La commande tenue : l'avis l'attend, puis l'achat, rangé derrière lui.
      const held = await heldOpen(owner);
      await sql`select 1 from game.shop_orders where id = ${orderId} for update`.execute(held.trx);
      const paying = notify(orderId, input.priceCents, 'payment.succeeded');
      expect(await waitUntil(async () => (await blockedBy(owner, held.pid)).length === 1)).toBe(
        true,
      );
      const buying = checkout(user, input);
      expect(await waitUntil(async () => (await waiting()) >= 2)).toBe(true);
      await held.release();
      expect(await paying).toBe('applied');
      expect(await buying).toMatchObject({ status: 409, json: { error: { code } } });
      expect(await ordersOf(user)).toHaveLength(1);
    }
  });

  it('un droit accordé pendant que l’achat attend le verrou du compte est vu, bien que daté d’après son début', async () => {
    const user = await account(monthsBefore(30, 0));
    const orderId = (await checkout(user, gilded)).json.data?.orderId ?? '';
    const held = await heldOpen(owner);
    await sql`select pg_advisory_xact_lock(hashtextextended(${`shop:${user}`}, 1317))`.execute(
      held.trx,
    );
    // L'achat commence, puis attend ; l'avis, qui ne prend pas ce verrou, paie la commande et accorde le droit.
    const buying = checkout(user, gilded);
    expect(await waitUntil(async () => (await blockedBy(owner, held.pid)).length === 1)).toBe(true);
    expect(await notify(orderId, 200, 'payment.succeeded')).toBe('applied');
    await held.release();
    expect(await buying).toMatchObject({ status: 409, json: { error: { code: 'ALREADY_OWNED' } } });
    expect(await ordersOf(user)).toHaveLength(1);
  });
});
