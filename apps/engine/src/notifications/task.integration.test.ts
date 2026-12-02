import { randomUUID } from 'node:crypto';
import { createConfigLoader, ensureInitialConfig, INITIAL_CONFIG } from '@oikos/config';
import { createDb, serviceRoleUrl } from '@oikos/db';
import { sql } from 'kysely';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { decryptPayload, newDevice, startFakePushService } from '../push/fake-push.fixtures';
import { generateVapidKeys } from '../push/vapid';
import { vapidFromPrivateKey } from '../push/webpush';
import { runNotifications } from './task';

// De l'événement de domaine à l'appareil (#759), contre Supabase local et un service push factice sur 127.0.0.1.
const DATABASE_URL =
  process.env['DATABASE_URL'] ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const db = createDb(serviceRoleUrl(DATABASE_URL));
const owner = createDb(DATABASE_URL);
const vapid = vapidFromPrivateKey(generateVapidKeys().privateKey, 'mailto:x@example.test');
const config = createConfigLoader(db);
let service: Awaited<ReturnType<typeof startFakePushService>>;
beforeAll(async () => {
  await ensureInitialConfig(db, INITIAL_CONFIG);
  service = await startFakePushService();
});
afterAll(() => Promise.all([db.destroy(), owner.destroy(), service.close()]));
beforeEach(async () => {
  await sql`update game.event_cursors set seq = (select coalesce(max(seq), 0) from game.domain_events),
    stuck_since = null where consumer = 'notifications'`.execute(owner);
  await sql`update game.notifications set push_status = 'skipped' where push_status = 'pending'`.execute(
    owner,
  );
  await sql`update game.push_deliveries set status = 'failed' where status = 'pending'`.execute(
    owner,
  );
});
const run = (withKeys = true) =>
  runNotifications(db, {
    now: new Date(),
    config,
    vapid: withKeys ? vapid : null,
    fetch: service.fetch,
  });

/** Un monde, une cité, la maison d'Alice (anglais, un appareil) ; et l'arrivée d'un de ses navires. */
async function arrival() {
  const [worldId, cityId, otherId, houseId, userId] = [0, 1, 2, 3, 4].map(() => randomUUID()) as [
    string,
    string,
    string,
    string,
    string,
  ];
  const device = newDevice();
  const path = `/${randomUUID()}`;
  await owner.transaction().execute(async (trx) => {
    await sql`insert into game.worlds (id, slug, name) values (${worldId}, ${`t-${worldId.slice(0, 12)}`}, 'T')`.execute(
      trx,
    );
    await sql`insert into game.cities (id, world_id, slug, name) values (${cityId}, ${worldId}, 'halos', 'H'),
      (${otherId}, ${worldId}, 'elaia', 'E')`.execute(trx);
    await sql`insert into auth.users (id, email) values (${userId}, ${`${userId}@example.test`})`.execute(
      trx,
    );
    await sql`insert into game.account_locales (user_id, locale) values (${userId}, 'en')`.execute(
      trx,
    );
    await sql`insert into game.houses (id, world_id, user_id, name, blazon) values (${houseId}, ${worldId}, ${userId}, 'Alcméonides', '{}')`.execute(
      trx,
    );
    await sql`insert into game.push_subscriptions (user_id, endpoint, p256dh, auth, device)
      values (${userId}, ${`https://updates.push.services.mozilla.com${path}`}, ${device.p256dh}, ${device.auth}, 'Firefox')`.execute(
      trx,
    );
    await sql`insert into game.domain_events (type, payload) values ('VoyageArrived', ${JSON.stringify(
      {
        voyageId: randomUUID(),
        shipId: randomUUID(),
        houseId,
        fromCityId: otherId,
        toCityId: cityId,
        arrivesAt: '2026-12-01T10:00:00.000Z',
        arrivedAt: '2026-12-01T10:00:00.000Z',
        cargo: [],
      },
    )})`.execute(trx);
  });
  const received = () =>
    service.received
      .filter((request) => request.path === path)
      .map((request) => JSON.parse(decryptPayload(request.body, device).toString()) as unknown);
  return { userId, received };
}

describe('tâche des notifications (#759)', () => {
  it('un événement de domaine arrive sur l’appareil, une fois, dans la langue du compte', async () => {
    const alice = await arrival();
    const result = await run();
    expect(result.filled).toMatchObject({ created: 1 });
    expect(result.planned).toMatchObject({ pushes: 1 });
    expect(result.delivered).toMatchObject({ sent: 1 });
    expect(alice.received()).toEqual([
      { type: 'ship_arrived', title: 'Ship arrived', body: 'Your ship has docked in Halos.' },
    ]);
    await run();
    expect(alice.received()).toHaveLength(1);
  });

  it('sans clé VAPID, la liste se remplit et rien ne part ; trop ancienne ensuite, la notification est écartée', async () => {
    const alice = await arrival();
    const result = await run(false);
    expect(result).toMatchObject({ filled: { created: 1 }, planned: null, delivered: null });
    await sql`update game.notifications set created_at = now() - interval '25 hours' where user_id = ${alice.userId}`.execute(
      owner,
    );
    expect((await run()).planned).toMatchObject({ pushes: 0, skipped: 1 });
    expect(alice.received()).toEqual([]);
  });

  it('purge les notifications plus anciennes que `retentionDays`, jamais les récentes', async () => {
    const alice = await arrival();
    await run(false);
    await sql`insert into game.notifications (user_id, type, event_id, params, created_at, push_status)
      values (${alice.userId}, 'omen', ${randomUUID()}, '{}', now() - interval '31 days', 'skipped')`.execute(
      owner,
    );
    expect((await run(false)).purged).toBeGreaterThanOrEqual(1);
    const { rows } = await sql<{
      type: string;
    }>`select type from game.notifications where user_id = ${alice.userId}`.execute(owner);
    expect(rows.map((row) => row.type)).toEqual(['ship_arrived']);
  });
});
