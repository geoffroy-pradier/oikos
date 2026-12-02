import type { AdminRole, AdminShopData } from '@oikos/contracts';
import type { Hono } from 'hono';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { app, buy, db, newCity, newHouse, notify, owner } from './cosmetics.integration-fixtures';
import { newAccount } from './test-config';

// Module Boutique d'Olympe (#754), contre Supabase local : lecture des commandes, remboursements, droits et avis non
// appliqués, filtrable par compte, réservée au super-administrateur et au support.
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
async function read(token: string, query = '', on: Pick<Hono, 'request'> = app) {
  const res = await on.request(`/api/admin/shop${query}`, {
    headers: { authorization: `Bearer ${token}` },
  });
  const body = (await res.json()) as { data?: AdminShopData; error?: { code: string } };
  return { status: res.status, body };
}

let cityId = '';
beforeAll(async () => {
  ({ cityId } = await newCity());
});

describe('module Boutique d’Olympe (#754)', () => {
  it('le support lit les commandes, abonnements, remboursements et droits d’un compte, et de lui seul', async () => {
    const [support, alice, bob] = [
      await member('support'),
      await newHouse(cityId, 'Alcmeonides'),
      await newHouse(cityId, 'Philaides'),
    ];
    const subscription = await buy(alice.user, 'patron_month', 499);
    const star = await buy(alice.user, 'blazon_star', 300);
    await buy(bob.user, 'frame_laurel', 200);
    await sql`insert into game.shop_refunds (order_id, requested_by, reason)
      values (${star}, ${support}, 'Achat en double')`.execute(owner);
    expect((await notify(star, 300, 'payment.refunded')).data?.outcome).toBe('applied');
    const { status, body } = await read(`aal2:${support}`, `?userId=${alice.user}`);
    expect(status).toBe(200);
    expect(body.data?.userId).toBe(alice.user);
    expect(body.data?.orders.map((order) => [order.id, order.status, order.subscription])).toEqual([
      [star, 'refunded', false],
      [subscription, 'paid', true],
    ]);
    expect(body.data?.orders[0]?.refund).toMatchObject({
      requestedBy: support,
      reason: 'Achat en double',
    });
    expect(body.data?.orders[1]?.refund).toBeNull();
    expect(
      body.data?.entitlements.map((row) => [row.orderId, row.entitlement, row.revokedAt !== null]),
    ).toEqual([
      [subscription, 'patron', false],
      [star, 'blazon_star', true],
    ]);
    expect(new Set(body.data?.entitlements.map((row) => row.userId))).toEqual(
      new Set([alice.user]),
    );
    const all = await read(`aal2:${await member('super_admin')}`);
    expect(all.body.data?.orders.map((order) => order.userId)).toContain(bob.user);
    expect((await read(`aal2:${support}`, '?userId=not-a-uuid')).body.error?.code).toBe(
      'VALIDATION_FAILED',
    );
  });

  it('les avis encaissés sans effet sont listés, même après l’effacement du compte', async () => {
    const support = await member('support');
    // Un compte sans maison, que l'effacement emporte avec ses commandes.
    const user = await newAccount(owner);
    await owner
      .insertInto('game.birth_declarations')
      .values({ user_id: user, birth_year: 1990, birth_month: 6 })
      .execute();
    const orderId = await buy(user, 'frame_gilded', 200);
    // Un second paiement de la même commande : encaissé, sans droit de plus.
    expect((await notify(orderId, 200)).data?.outcome).toBe('ignored');
    const filtered = await read(`aal2:${support}`, `?userId=${user}`);
    expect(filtered.body.data?.unappliedNotices).toMatchObject([
      { kind: 'payment.succeeded', orderId },
    ]);
    await sql`delete from auth.users where id = ${user}`.execute(owner);
    // Un renouvellement arrivé après l'effacement : la commande est partie avec le compte.
    expect((await notify(orderId, 200, 'renewal.succeeded')).data?.outcome).toBe('ignored');
    const all = await read(`aal2:${support}`);
    const unapplied = all.body.data?.unappliedNotices ?? [];
    expect(
      unapplied.filter((notice) => notice.orderId === null).map((notice) => notice.kind),
    ).toContain('renewal.succeeded');
    expect((await read(`aal2:${support}`, `?userId=${user}`)).body.data?.orders).toEqual([]);
  });

  it('refusée à tout autre rôle, sans second facteur et sans rôle', async () => {
    for (const role of ['game_designer', 'community_manager', 'moderator', 'observer'] as const)
      expect(await read(`aal2:${await member(role)}`)).toMatchObject({
        status: 403,
        body: { error: { code: 'FORBIDDEN' } },
      });
    expect((await read(await member('support'))).status).toBe(403);
    expect((await read(`aal2:${await newAccount(owner)}`)).status).toBe(403);
  });
});
