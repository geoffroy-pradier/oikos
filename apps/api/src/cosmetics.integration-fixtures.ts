import { randomBytes, randomUUID } from 'node:crypto';
import { createDb, serviceRoleUrl } from '@oikos/db';
import { createFakeProvider, type PaymentNotice } from '@oikos/payments';
import { sql } from 'kysely';
import { expect } from 'vitest';
import { createApp } from './app';
import { unlimited } from './rate-limit';
import { createTelemetry } from './telemetry';
import { newAccount, testConfig, testVerifier } from './test-config';

// Banc des cosmétiques et du don à la cité (#753), contre Supabase local : une boutique au fournisseur factice, des
// maisons fondées par `house.create`, des achats payés par un avis signé, comme le ferait le fournisseur.
const DATABASE_URL =
  process.env['DATABASE_URL'] ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
export const db = createDb(serviceRoleUrl(DATABASE_URL));
export const owner = createDb(DATABASE_URL);
// Secret tiré à chaque exécution : aucun secret n'est versionné.
export const payments = createFakeProvider({
  secret: randomBytes(32).toString('hex'),
  publicUrl: 'http://127.0.0.1:8787',
});
export const app = createApp({
  db,
  telemetry: createTelemetry(db),
  verifyToken: testVerifier,
  loadConfig: testConfig,
  rateLimiter: unlimited,
  settings: { allowSelfReview: false, payments },
});

export type Reply<T = Record<string, unknown>> = {
  status: number;
  body: { ok: boolean; data?: T; error?: { code: string } };
};
export async function send<T = Record<string, unknown>>(
  user: string,
  command: string,
  input: unknown,
  key: string = randomUUID(),
): Promise<Reply<T>> {
  const res = await app.request(`/api/commands/${command}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'Idempotency-Key': key,
      authorization: `Bearer ${user}`,
    },
    body: JSON.stringify(input),
  });
  return { status: res.status, body: (await res.json()) as Reply<T>['body'] };
}

/** Un monde et une cité neufs. */
export async function newCity() {
  const [worldId, cityId, slug] = [randomUUID(), randomUUID(), randomUUID().slice(0, 8)];
  await sql`insert into game.worlds (id, slug, name) values (${worldId}, ${`w-${slug}`}, 'Monde')`.execute(
    owner,
  );
  await sql`insert into game.cities (id, world_id, slug, name)
    values (${cityId}, ${worldId}, ${`c-${slug}`}, 'Kallistè')`.execute(owner);
  return { worldId, cityId };
}

/** Un compte majeur et sa maison, fondée par la commande du jeu. */
export async function newHouse(cityId: string, name: string) {
  const user = await newAccount(owner);
  const blazon = { shape: 'hoplon', tincture: 'aegean', emblem: 'owl' };
  const reply = await send<{ houseId: string }>(user, 'house.create', {
    cityId,
    name,
    blazon,
    birth: { year: 1990, month: 6 },
  });
  if (!reply.body.data) throw new Error(`house.create: ${reply.body.error?.code}`);
  return { user, houseId: reply.body.data.houseId };
}

/** Avis signé du fournisseur sur une commande, remis à la route d'avis. */
export async function notify(
  orderId: string,
  amountCents: number,
  kind: PaymentNotice['kind'] = 'payment.succeeded',
) {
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
  return (await res.json()) as { data?: { outcome: string } };
}

/** Achète une offre et la paie : commande ouverte au prix vu, avis de paiement appliqué. */
export async function buy(user: string, offerId: string, priceCents: number) {
  const reply = await send<{ orderId: string }>(user, 'shop.checkout', { offerId, priceCents });
  const orderId = reply.body.data?.orderId;
  if (!orderId) throw new Error(`shop.checkout: ${reply.body.error?.code}`);
  expect((await notify(orderId, priceCents)).data?.outcome).toBe('applied');
  return orderId;
}

/**
 * Ce que le jeu compte pour une maison : solde et écritures de ses comptes, stocks et mouvements de ses inventaires,
 * Timè, Charis et Hybris et leurs journaux. Un achat ou un don ne doit rien y changer.
 */
export async function houseValues(houseId: string) {
  const { rows } = await sql<{ values: string }>`select
      (select coalesce(sum(balance), 0) from game.accounts where house_id = ${houseId}) || '/'
      || (select count(*) from game.ledger_lines l join game.accounts a on a.id = l.account_id
          where a.house_id = ${houseId}) || '/'
      || (select coalesce(sum(quantity), 0) from game.inventories where house_id = ${houseId}) || '/'
      || (select count(*) from game.stock_ledger s join game.inventories i
            on i.id in (s.from_inventory_id, s.to_inventory_id) where i.house_id = ${houseId}) || '/'
      || (select coalesce(sum(honor), 0) from game.honor where house_id = ${houseId}) || '/'
      || (select count(*) from game.honor_ledger where house_id = ${houseId}) || '/'
      || (select coalesce(sum(charis), 0) from game.favor where house_id = ${houseId}) || '/'
      || (select count(*) from game.favor_ledger where house_id = ${houseId}) || '/'
      || (select coalesce(sum(gauge), 0) from game.hubris where house_id = ${houseId}) || '/'
      || (select count(*) from game.hubris_ledger where house_id = ${houseId}) as values`.execute(
    owner,
  );
  return rows[0]?.values;
}

/** Lecture au nom d'un joueur connecté, sous les règles par ligne. */
export const readAs = <T>(user: string, query: string) =>
  owner.transaction().execute(async (trx) => {
    const claims = JSON.stringify({ sub: user, role: 'authenticated' });
    await sql`select set_config('request.jwt.claims', ${claims}, true),
      set_config('role', 'authenticated', true)`.execute(trx);
    return (await sql.raw<T>(query).execute(trx)).rows;
  });
