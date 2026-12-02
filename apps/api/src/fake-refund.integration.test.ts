import { randomBytes, randomUUID } from 'node:crypto';
import { createFakeProvider } from '@oikos/payments';
import type { Hono } from 'hono';
import { sql } from 'kysely';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { createApp } from './app';
import { buy, db, newCity, newHouse, owner } from './cosmetics.integration-fixtures';
import { unlimited } from './rate-limit';
import { createTelemetry } from './telemetry';
import { newAccount, testConfig, testVerifier } from './test-config';

// Remboursement de bout en bout par le fournisseur factice (#754), contre Supabase local : la demande d'Olympe est
// acceptée, puis le factice remet lui-même l'avis signé à la route d'avis, qui retire le droit.
const staff: string[] = [];
afterAll(async () => {
  await sql`delete from admin.roles where user_id = any(${staff}::uuid[])`.execute(owner);
  await Promise.all([db.destroy(), owner.destroy()]);
});

describe('fournisseur factice et remboursement (#754)', () => {
  it('la demande acceptée, l’avis arrive après coup et retire le droit', async () => {
    const [root, support] = [await newAccount(owner), await newAccount(owner)];
    staff.push(root, support);
    await sql`insert into admin.roles (user_id, role) values (${root}, 'super_admin')`.execute(
      owner,
    );
    await sql`insert into admin.roles (user_id, role, granted_by)
      values (${support}, 'support', ${root})`.execute(owner);
    const { user } = await newHouse((await newCity()).cityId, 'Bacchiades');
    const orderId = await buy(user, 'blazon_lyre', 300);
    // L'application qui reçoit les avis du factice : celle-là même qui demande le remboursement.
    const api: { target?: Pick<Hono, 'request'> } = {};
    const payments = createFakeProvider({
      secret: randomBytes(32).toString('hex'),
      publicUrl: 'http://127.0.0.1:8787',
      deliver: async (url, init) => {
        await api.target?.request(new URL(url).pathname, init);
      },
    });
    const target = createApp({
      db,
      telemetry: createTelemetry(db),
      verifyToken: testVerifier,
      rateLimiter: unlimited,
      loadConfig: testConfig,
      settings: { allowSelfReview: false, payments },
    });
    api.target = target;
    const reply = await target.request('/api/commands/admin.refundOrder', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'Idempotency-Key': randomUUID(),
        authorization: `Bearer aal2:${support}`,
      },
      body: JSON.stringify({ orderId, reason: 'Rétractation' }),
    });
    expect(reply.status).toBe(200);
    await vi.waitFor(async () => {
      const order = await owner
        .selectFrom('game.shop_orders')
        .select('status')
        .where('id', '=', orderId)
        .executeTakeFirstOrThrow();
      expect(order.status).toBe('refunded');
    });
    const notices = await owner
      .selectFrom('game.payment_notices')
      .select(['kind', 'outcome'])
      .where('order_id', '=', orderId)
      .orderBy('received_at')
      .execute();
    expect(notices).toEqual([
      { kind: 'payment.succeeded', outcome: 'applied' },
      { kind: 'payment.refunded', outcome: 'applied' },
    ]);
    const right = await owner
      .selectFrom('game.entitlements')
      .select('revoked_at')
      .where('order_id', '=', orderId)
      .executeTakeFirstOrThrow();
    expect(right.revoked_at).not.toBeNull();
  });
});
