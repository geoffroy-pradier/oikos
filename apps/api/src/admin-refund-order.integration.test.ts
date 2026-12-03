import { randomBytes, randomUUID } from 'node:crypto';
import type { AdminRole } from '@oikos/contracts';
import { createFakeProvider } from '@oikos/payments';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from './app';
import {
  app,
  buy,
  db,
  newCity,
  newHouse,
  notify,
  owner,
  payments,
  send,
} from './cosmetics.integration-fixtures';
import { unlimited } from './rate-limit';
import { createTelemetry } from './telemetry';
import { newAccount, testConfig, testVerifier } from './test-config';

// Remboursement demandé d'Olympe (#754), contre Supabase local : réservé au super-administrateur et au support, par la
// route d'administration comme par celle des commandes ; une demande par commande payée, portée au fournisseur dans la
// transaction ; l'avis du fournisseur seul retire les droits. Tracé au journal d'audit, motif compris.
const staff: string[] = [];
afterAll(async () => {
  await sql`delete from admin.roles where user_id = any(${staff}::uuid[])`.execute(owner);
  await Promise.all([db.destroy(), owner.destroy()]);
});
let root: Promise<string> | undefined;
async function member(role: AdminRole) {
  root ??= (async () => {
    const first = await newAccount(owner);
    staff.push(first);
    await sql`insert into admin.roles (user_id, role) values (${first}, 'super_admin')`.execute(
      owner,
    );
    return first;
  })();
  const id = await newAccount(owner);
  staff.push(id);
  await sql`insert into admin.roles (user_id, role, granted_by) values (${id}, ${role}, ${await root})`.execute(
    owner,
  );
  return id;
}
/** Par la route d'administration du module Boutique. */
async function viaAdmin(token: string, input: unknown, key: string = randomUUID(), on = app) {
  const res = await on.request('/api/admin/shop/refunds', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'Idempotency-Key': key,
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(input),
  });
  const body = (await res.json()) as {
    ok: boolean;
    data?: Record<string, unknown>;
    error?: { code: string };
  };
  return { status: res.status, replayed: res.headers.get('Idempotent-Replay'), body };
}
const viaCommands = (token: string, input: unknown) => send(token, 'admin.refundOrder', input);
const requestOf = (orderId: string) =>
  owner
    .selectFrom('game.shop_refunds')
    .selectAll()
    .where('order_id', '=', orderId)
    .executeTakeFirst();
const statusOf = async (orderId: string) =>
  (
    await owner
      .selectFrom('game.shop_orders')
      .select('status')
      .where('id', '=', orderId)
      .executeTakeFirstOrThrow()
  ).status;

let cityId = '';
beforeAll(async () => {
  ({ cityId } = await newCity());
});

describe('admin.refundOrder (#754)', () => {
  it('le support demande le remboursement ; l’avis du fournisseur seul retire le droit ; l’audit garde le motif', async () => {
    const [support, { user }] = [await member('support'), await newHouse(cityId, 'Alcmeonides')];
    const orderId = await buy(user, 'patron_month', 499);
    const input = { orderId, reason: 'Achat en double, demande écrite' };
    const key = randomUUID();
    const reply = await viaAdmin(`aal2:${support}`, input, key);
    expect(reply).toMatchObject({ status: 200, body: { ok: true, data: { orderId } } });
    expect(await viaAdmin(`aal2:${support}`, input, key)).toMatchObject({
      status: 200,
      replayed: 'true',
    });
    expect(await requestOf(orderId)).toMatchObject({ requested_by: support, reason: input.reason });
    expect(await statusOf(orderId)).toBe('paid');
    expect((await notify(orderId, 499, 'payment.refunded')).data?.outcome).toBe('applied');
    expect(await statusOf(orderId)).toBe('refunded');
    const audit = await app.request('/api/admin/audit?limit=100', {
      headers: { authorization: `Bearer aal2:${await root}` },
    });
    const { data } = (await audit.json()) as { data: { entries: Record<string, unknown>[] } };
    const entry = data.entries.find((row) => row['userId'] === support);
    expect(entry).toMatchObject({ command: 'admin.refundOrder', status: 'ok' });
    const [log] = (
      await sql<{ input: unknown; id: string }>`select id, input from game.command_log
        where user_id = ${support} and command = 'admin.refundOrder'`.execute(owner)
    ).rows;
    expect(log?.input).toEqual(input);
    const events = await sql<{
      type: string;
      payload: unknown;
    }>`select type, payload from game.domain_events
      where command_id = ${log?.id ?? ''}`.execute(owner);
    expect(events.rows).toEqual([
      { type: 'ShopRefundRequested', payload: { orderId, userId: user } },
    ]);
    expect((await viaCommands(`aal2:${support}`, input)).body.error?.code).toBe('ALREADY_REFUNDED');
  });

  it('le super-administrateur le peut par la route des commandes ; tout autre rôle reçoit 403 sur les deux routes', async () => {
    const { user } = await newHouse(cityId, 'Philaides');
    const orderId = await buy(user, 'blazon_star', 300);
    const input = { orderId, reason: 'Erreur de paiement' };
    for (const role of ['game_designer', 'community_manager', 'moderator', 'observer'] as const) {
      const other = await member(role);
      expect((await viaAdmin(`aal2:${other}`, input)).status).toBe(403);
      expect(await viaCommands(`aal2:${other}`, input)).toMatchObject({
        status: 403,
        body: { error: { code: 'FORBIDDEN' } },
      });
    }
    const support = await member('support');
    // Sans second facteur, ou sans rôle, rien non plus.
    expect((await viaAdmin(support, input)).status).toBe(403);
    expect((await viaCommands(support, input)).status).toBe(403);
    expect((await viaAdmin(`aal2:${user}`, input)).status).toBe(403);
    expect((await viaCommands(`aal2:${user}`, input)).status).toBe(403);
    expect(await requestOf(orderId)).toBeUndefined();
    const admin = await member('super_admin');
    expect(await viaCommands(`aal2:${admin}`, input)).toMatchObject({ status: 200 });
    expect(await requestOf(orderId)).toMatchObject({ requested_by: admin });
  });

  it('une seule demande par commande, même doublée en même temps ; jamais pour soi ni sans paiement', async () => {
    const [support, { user }] = [await member('support'), await newHouse(cityId, 'Cypselides')];
    const orderId = await buy(user, 'frame_laurel', 200);
    const input = { orderId, reason: 'Rétractation' };
    const replies = await Promise.all([1, 2, 3].map(() => viaAdmin(`aal2:${support}`, input)));
    expect(replies.map((reply) => reply.body.error?.code ?? 'ok').sort()).toEqual([
      'REFUND_REQUESTED',
      'REFUND_REQUESTED',
      'ok',
    ]);
    // Un autre cosmétique : celui de la commande payée court encore, son achat serait refusé (#1317).
    const open = await send<{ orderId: string }>(user, 'shop.checkout', {
      offerId: 'blazon_star',
      priceCents: 300,
    });
    const openId = open.body.data?.orderId ?? '';
    expect(
      (await viaAdmin(`aal2:${support}`, { orderId: openId, reason: 'x' })).body.error?.code,
    ).toBe('ORDER_NOT_PAID');
    expect(
      (await viaAdmin(`aal2:${support}`, { orderId: randomUUID(), reason: 'x' })).body.error?.code,
    ).toBe('ORDER_NOT_FOUND');
    expect((await viaAdmin(`aal2:${support}`, { orderId, reason: '   ' })).body.error?.code).toBe(
      'VALIDATION_FAILED',
    );
    await owner
      .insertInto('game.birth_declarations')
      .values({ user_id: support, birth_year: 1990, birth_month: 6 })
      .execute();
    const own = await buy(support, 'frame_gilded', 200);
    expect(
      (await viaAdmin(`aal2:${support}`, { orderId: own, reason: 'x' })).body.error?.code,
    ).toBe('SELF_REFUND');
    expect(await requestOf(own)).toBeUndefined();
  });

  it('un refus du fournisseur annule la demande ; sans fournisseur, la boutique est fermée', async () => {
    const [support, { user }] = [await member('support'), await newHouse(cityId, 'Bacchiades')];
    const orderId = await buy(user, 'blazon_lyre', 300);
    const refusing = { ...payments, refundOrder: () => Promise.reject(new Error('provider down')) };
    const deps = {
      db,
      telemetry: createTelemetry(db),
      verifyToken: testVerifier,
      rateLimiter: unlimited,
      loadConfig: testConfig,
    };
    const down = createApp({ ...deps, settings: { allowSelfReview: false, payments: refusing } });
    const input = { orderId, reason: 'Erreur' };
    expect((await viaAdmin(`aal2:${support}`, input, randomUUID(), down)).status).toBe(500);
    expect(await requestOf(orderId)).toBeUndefined();
    const closed = createApp({ ...deps, settings: { allowSelfReview: false } });
    expect((await viaAdmin(`aal2:${support}`, input, randomUUID(), closed)).body.error?.code).toBe(
      'SHOP_CLOSED',
    );
    // Un autre fournisseur factice, au même nom, sert de nouveau : la demande passe.
    const again = createFakeProvider({
      secret: randomBytes(32).toString('hex'),
      publicUrl: 'http://127.0.0.1:8787',
    });
    const up = createApp({ ...deps, settings: { allowSelfReview: false, payments: again } });
    expect((await viaAdmin(`aal2:${support}`, input, randomUUID(), up)).status).toBe(200);
  });
});
