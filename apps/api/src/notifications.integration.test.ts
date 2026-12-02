import { randomBytes, randomUUID } from 'node:crypto';
import { PUSH_SETTINGS } from '@oikos/config/push';
import { NOTIFICATION_TYPES } from '@oikos/contracts';
import { createDb, serviceRoleUrl } from '@oikos/db';
import { sql } from 'kysely';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from './app';
import { unlimited } from './rate-limit';
import { createTelemetry } from './telemetry';
import { newAccount, testConfig, testVerifier } from './test-config';

// Notifications push (#758), contre Supabase local : abonnements par appareil, préférences par type, un événement par
// changement réel, même sous des envois simultanés ; ni le journal, ni une réponse, ni un événement ne portent le point
// d'envoi ou les clés.
const DATABASE_URL =
  process.env['DATABASE_URL'] ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const db = createDb(serviceRoleUrl(DATABASE_URL));
const owner = createDb(DATABASE_URL);
const app = createApp({
  db,
  telemetry: createTelemetry(db),
  verifyToken: testVerifier,
  rateLimiter: unlimited,
  loadConfig: testConfig,
});
afterAll(() => Promise.all([db.destroy(), owner.destroy()]));

async function post(command: string, userId: string, input: unknown, key = randomUUID()) {
  const res = await app.request(`/api/commands/notifications.${command}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'Idempotency-Key': key,
      authorization: `Bearer ${userId}`,
    },
    body: JSON.stringify(input),
  });
  const text = await res.text();
  return {
    status: res.status,
    replayed: res.headers.get('Idempotent-Replay'),
    text,
    json: JSON.parse(text) as { ok: boolean; data?: unknown; error?: { code: string } },
  };
}
/** Un abonnement tel que le donne un navigateur, sur un point d'envoi neuf. */
const device = (name = 'Firefox · Linux') => ({
  endpoint: `https://updates.push.services.mozilla.com/wpush/v2/${randomUUID()}`,
  keys: {
    p256dh: Buffer.concat([Buffer.from([4]), randomBytes(64)]).toString('base64url'),
    auth: randomBytes(16).toString('base64url'),
  },
  device: name,
});
const devicesOf = async (user: string) =>
  owner
    .selectFrom('game.push_subscriptions')
    .select(['id', 'endpoint', 'device'])
    .where('user_id', '=', user)
    .orderBy('created_at')
    .orderBy('id')
    .execute();
const eventsOf = async (user: string) =>
  (
    await sql<{ type: string; payload: Record<string, unknown> }>`select type, payload
      from game.domain_events where payload->>'userId' = ${user} order by seq`.execute(owner)
  ).rows.map(({ type, payload }): Record<string, unknown> => ({
    type,
    ...payload,
    userId: undefined,
  }));

describe('notifications.subscribe (#758)', () => {
  it('abonne un appareil ; le même abonnement, renvoyé, ne change rien', async () => {
    const user = await newAccount(owner);
    const phone = device('Chrome · Android');
    const first = await post('subscribe', user, phone);
    expect(first).toMatchObject({ status: 200, json: { ok: true } });
    const { subscriptionId } = first.json.data as { subscriptionId: string };
    expect(await devicesOf(user)).toEqual([
      { id: subscriptionId, endpoint: phone.endpoint, device: 'Chrome · Android' },
    ]);
    const again = await post('subscribe', user, { ...phone, device: ' Chrome · Android ' });
    expect(again.json).toEqual({ ok: true, data: { subscriptionId } });
    expect(await eventsOf(user)).toEqual([{ type: 'PushSubscribed', subscriptionId }]);
  });

  it('ne garde le point d’envoi et les clés ni au journal, ni dans la réponse, ni dans un événement', async () => {
    const user = await newAccount(owner);
    const phone = device();
    const key = randomUUID();
    const answers = [
      await post('subscribe', user, phone, key),
      await post('subscribe', user, phone, key),
      await post('subscribe', user, { ...phone, endpoint: 'https://evil.example/x' }),
      await post('unsubscribe', user, { endpoint: phone.endpoint }),
    ];
    expect(answers[1]?.replayed).toBe('true');
    const { rows } = await sql<{ text: string }>`select input::text || response::text as text
      from game.command_log where user_id = ${user}
      union all select payload::text from game.domain_events where payload->>'userId' = ${user}`.execute(
      owner,
    );
    // Trois lignes de journal (le rejeu n'en écrit pas) et deux événements.
    expect(rows).toHaveLength(5);
    const secrets = [phone.endpoint.split('/').at(-1), phone.keys.p256dh, phone.keys.auth, 'evil'];
    for (const text of [...rows.map((row) => row.text), ...answers.map((answer) => answer.text)])
      for (const secret of secrets) expect(text).not.toContain(secret);
  });

  it('refuse un service push inconnu, sans rien écrire', async () => {
    const user = await newAccount(owner);
    for (const endpoint of ['https://evil.example/x', 'https://127.0.0.1/x']) {
      const refused = await post('subscribe', user, { ...device(), endpoint });
      expect(refused).toMatchObject({ json: { error: { code: 'PUSH_SERVICE_NOT_ALLOWED' } } });
    }
    for (const input of [{ ...device(), endpoint: 'http://fcm.googleapis.com/x' }, {}])
      expect((await post('subscribe', user, input)).json.error?.code).toBe('VALIDATION_FAILED');
    expect(await devicesOf(user)).toEqual([]);
    expect(await eventsOf(user)).toEqual([]);
  });

  it('un appareil n’appartient qu’au dernier compte qui l’abonne ; de nouvelles clés le remplacent', async () => {
    const [alice, bob] = [await newAccount(owner), await newAccount(owner)];
    const shared = device();
    const { subscriptionId: first } = (await post('subscribe', alice, shared)).json.data as {
      subscriptionId: string;
    };
    const renewed = { ...shared, keys: device().keys };
    const { subscriptionId: second } = (await post('subscribe', alice, renewed)).json.data as {
      subscriptionId: string;
    };
    const { subscriptionId: third } = (await post('subscribe', bob, renewed)).json.data as {
      subscriptionId: string;
    };
    expect(await devicesOf(alice)).toEqual([]);
    expect((await devicesOf(bob)).map((row) => row.id)).toEqual([third]);
    expect(await eventsOf(alice)).toEqual([
      { type: 'PushSubscribed', subscriptionId: first },
      { type: 'PushUnsubscribed', subscriptionId: first, reason: 'replaced' },
      { type: 'PushSubscribed', subscriptionId: second },
      { type: 'PushUnsubscribed', subscriptionId: second, reason: 'replaced' },
    ]);
    expect(await eventsOf(bob)).toEqual([{ type: 'PushSubscribed', subscriptionId: third }]);
  });

  it(`garde au plus ${PUSH_SETTINGS.maxSubscriptionsPerAccount} appareils par compte, en retirant les plus anciens`, async () => {
    const user = await newAccount(owner);
    const max = PUSH_SETTINGS.maxSubscriptionsPerAccount;
    const ids: string[] = [];
    for (let index = 0; index < max + 2; index += 1)
      ids.push(
        (
          (await post('subscribe', user, device(`Appareil ${index}`))).json.data as {
            subscriptionId: string;
          }
        ).subscriptionId,
      );
    expect((await devicesOf(user)).map((row) => row.id)).toEqual(ids.slice(2));
    const evicted = (await eventsOf(user)).filter((event) => event.type === 'PushUnsubscribed');
    expect(evicted).toEqual(
      ids
        .slice(0, 2)
        .map((id) => ({ type: 'PushUnsubscribed', subscriptionId: id, reason: 'evicted' })),
    );
  });

  it('sous des abonnements simultanés : la limite tient, et un appareil disputé n’a qu’un compte', async () => {
    const user = await newAccount(owner);
    const max = PUSH_SETTINGS.maxSubscriptionsPerAccount;
    const answers = await Promise.all(
      Array.from({ length: max + 4 }, () => post('subscribe', user, device())),
    );
    expect(answers.map((answer) => answer.status)).toEqual(Array(max + 4).fill(200));
    expect(await devicesOf(user)).toHaveLength(max);
    const events = await eventsOf(user);
    expect(events.filter((event) => event.reason === 'evicted')).toHaveLength(4);

    const [alice, bob] = [await newAccount(owner), await newAccount(owner)];
    const shared = device();
    const contested = await Promise.all(
      Array.from({ length: 8 }, (_, index) => post('subscribe', index % 2 ? alice : bob, shared)),
    );
    expect(contested.map((answer) => answer.status)).toEqual(Array(8).fill(200));
    const holders = await owner
      .selectFrom('game.push_subscriptions')
      .select('user_id')
      .where('endpoint', '=', shared.endpoint)
      .execute();
    expect(holders).toHaveLength(1);
    // Chaque compte a autant d'abonnements retirés que posés, sauf le détenteur final, qui en garde un.
    for (const user of [alice, bob]) {
      const own = await eventsOf(user);
      const added = own.filter((event) => event.type === 'PushSubscribed').length;
      const removed = own.filter((event) => event.type === 'PushUnsubscribed').length;
      expect(added - removed).toBe(holders[0]?.user_id === user ? 1 : 0);
    }
  });
});

describe('notifications.unsubscribe (#758)', () => {
  it('retire l’appareil du compte, une fois, et jamais celui d’un autre', async () => {
    const [alice, bob] = [await newAccount(owner), await newAccount(owner)];
    const [phone, laptop] = [device(), device()];
    const { subscriptionId } = (await post('subscribe', alice, phone)).json.data as {
      subscriptionId: string;
    };
    await post('subscribe', bob, laptop);
    expect((await post('unsubscribe', bob, { endpoint: phone.endpoint })).json).toEqual({
      ok: true,
      data: { removed: false },
    });
    expect(await devicesOf(alice)).toHaveLength(1);
    expect((await post('unsubscribe', alice, { endpoint: phone.endpoint })).json.data).toEqual({
      removed: true,
    });
    expect((await post('unsubscribe', alice, { endpoint: phone.endpoint })).json.data).toEqual({
      removed: false,
    });
    expect(await devicesOf(alice)).toEqual([]);
    expect(await devicesOf(bob)).toHaveLength(1);
    expect((await eventsOf(alice)).at(-1)).toEqual({
      type: 'PushUnsubscribed',
      subscriptionId,
      reason: 'unsubscribed',
    });
  });
});

describe('notifications.setPreferences (#758)', () => {
  const all = (enabled: boolean) =>
    Object.fromEntries(NOTIFICATION_TYPES.map((type) => [type, enabled]));

  it('coupe et rallume un type ; n’écrit et n’annonce que ce qui change', async () => {
    const user = await newAccount(owner);
    const set = async (preferences: unknown) =>
      (await post('setPreferences', user, { preferences })).json;
    expect(await set({ omen: false, order_executed: true })).toEqual({
      ok: true,
      data: { preferences: { ...all(true), omen: false } },
    });
    expect(await set({ omen: false })).toMatchObject({ data: { preferences: { omen: false } } });
    expect(await set({ omen: true, loan_due: false })).toEqual({
      ok: true,
      data: { preferences: { ...all(true), loan_due: false } },
    });
    const stored = await owner
      .selectFrom('game.notification_preferences')
      .select(['type', 'enabled'])
      .where('user_id', '=', user)
      .orderBy('type')
      .execute();
    expect(stored).toEqual([
      { type: 'loan_due', enabled: false },
      { type: 'omen', enabled: true },
    ]);
    expect(await eventsOf(user)).toEqual([
      { type: 'NotificationPreferencesSet', preferences: { omen: false } },
      { type: 'NotificationPreferencesSet', preferences: { omen: true, loan_due: false } },
    ]);
  });

  it('chaque type du contrat est admis par la base ; un type inconnu est refusé, sans rien écrire', async () => {
    const user = await newAccount(owner);
    for (const preferences of [{ newsletter: false }, { omen: false, chat: false }, {}]) {
      const refused = await post('setPreferences', user, { preferences });
      expect(refused).toMatchObject({
        status: 400,
        json: { error: { code: 'VALIDATION_FAILED' } },
      });
    }
    expect(await eventsOf(user)).toEqual([]);
    expect((await post('setPreferences', user, { preferences: all(false) })).json).toEqual({
      ok: true,
      data: { preferences: all(false) },
    });
  });

  it('sous des réglages simultanés, l’état gardé est celui du dernier événement', async () => {
    const user = await newAccount(owner);
    const answers = await Promise.all(
      Array.from({ length: 10 }, (_, index) =>
        post('setPreferences', user, { preferences: { vote_opened: index % 3 === 0 } }),
      ),
    );
    expect(answers.map((answer) => answer.status)).toEqual(Array(10).fill(200));
    const states = (await eventsOf(user)).map(
      (event) => (event['preferences'] as { vote_opened: boolean }).vote_opened,
    );
    expect(states.every((state, index) => state !== (index === 0 ? true : states[index - 1]))).toBe(
      true,
    );
    const stored = await owner
      .selectFrom('game.notification_preferences')
      .select('enabled')
      .where('user_id', '=', user)
      .executeTakeFirst();
    expect(stored?.enabled ?? true).toBe(states.at(-1) ?? true);
  });

  it('reste ouverte à un compte suspendu, qui doit pouvoir couper ce qui lui arrive', async () => {
    const [user, author] = [await newAccount(owner), await newAccount(owner)];
    const phone = device();
    await post('subscribe', user, phone);
    await sql`insert into admin.sanctions (user_id, kind, starts_at, ends_at, reason, author_id)
      values (${user}, 'suspension', now() - interval '1 minute', now() + interval '1 hour', 'Essai', ${author})`.execute(
      owner,
    );
    expect((await post('setPreferences', user, { preferences: all(false) })).status).toBe(200);
    expect((await post('unsubscribe', user, { endpoint: phone.endpoint })).json.data).toEqual({
      removed: true,
    });
  });
});
