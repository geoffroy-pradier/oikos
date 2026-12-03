import { randomBytes, randomUUID } from 'node:crypto';
import { inspect } from 'node:util';
import { PUSH_SETTINGS } from '@oikos/config/push';
import { NOTIFICATION_TYPES } from '@oikos/contracts';
import { createDb, serviceRoleUrl } from '@oikos/db';
import { sql } from 'kysely';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { createApp } from './app';
import { notificationsSubscribe } from './commands/notifications';
import { unlimited } from './rate-limit';
import { executeCommand } from './registry';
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

describe('point d’envoi canonique et journaux sans détail (#1295)', () => {
  it('deux casses de l’hôte désignent le même appareil : un seul détenteur, retiré sous l’une ou l’autre', async () => {
    const [alice, bob] = [await newAccount(owner), await newAccount(owner)];
    const shared = device();
    const upper = { ...shared, endpoint: shared.endpoint.replace('updates.push', 'UPDATES.Push') };
    expect(upper.endpoint).not.toBe(shared.endpoint);
    expect((await post('subscribe', alice, upper)).status).toBe(200);
    const { subscriptionId } = (await post('subscribe', bob, shared)).json.data as {
      subscriptionId: string;
    };
    const holders = await owner
      .selectFrom('game.push_subscriptions')
      .select(['id', 'user_id', 'endpoint'])
      .where(sql<boolean>`lower(endpoint) = ${shared.endpoint.toLowerCase()}`)
      .execute();
    expect(holders).toEqual([{ id: subscriptionId, user_id: bob, endpoint: shared.endpoint }]);
    expect((await eventsOf(alice)).map((event) => event.reason ?? event.type)).toEqual([
      'PushSubscribed',
      'replaced',
    ]);
    // Alice, qui ne le détient plus, ne le retire pas ; Bob le retire sous l'autre casse, avec un fragment.
    expect((await post('unsubscribe', alice, { endpoint: upper.endpoint })).json.data).toEqual({
      removed: false,
    });
    const variant = `${upper.endpoint}#x`;
    expect((await post('unsubscribe', bob, { endpoint: variant })).json.data).toEqual({
      removed: true,
    });
    expect(await devicesOf(bob)).toEqual([]);
  });

  it('une ligne gardée sous une forme non canonique est reprise : un seul détenteur, Alice prévenue', async () => {
    // Une ligne gardée (avant #1295, ou par l'ancien code) sous l'écriture reçue : l'hôte en majuscules, ou un fragment.
    for (const variant of [
      (endpoint: string) => endpoint.replace('updates.push', 'UPDATES.Push'),
      (endpoint: string) => `${endpoint}#x`,
    ]) {
      const [alice, bob] = [await newAccount(owner), await newAccount(owner)];
      const shared = device();
      const keys = device().keys;
      await owner
        .insertInto('game.push_subscriptions')
        .values({ user_id: alice, endpoint: variant(shared.endpoint), ...keys, device: 'Edge' })
        .execute();
      const response = await post('subscribe', bob, {
        ...shared,
        endpoint: variant(shared.endpoint),
      });
      const { subscriptionId } = response.json.data as { subscriptionId: string };
      const holders = await owner
        .selectFrom('game.push_subscriptions')
        .select(['id', 'user_id', 'endpoint'])
        .where(sql<boolean>`lower(endpoint) like ${`${shared.endpoint.toLowerCase()}%`}`)
        .execute();
      expect(holders).toEqual([{ id: subscriptionId, user_id: bob, endpoint: shared.endpoint }]);
      expect((await eventsOf(alice)).map((event) => event.reason)).toEqual(['replaced']);
    }
  });

  it('le même compte qui réabonne un appareil gardé sous une forme non canonique n’en garde qu’une ligne', async () => {
    const alice = await newAccount(owner);
    const phone = device();
    await owner
      .insertInto('game.push_subscriptions')
      .values({
        user_id: alice,
        endpoint: `${phone.endpoint}#x`,
        ...phone.keys,
        device: phone.device,
      })
      .execute();
    const { subscriptionId } = (
      await post('subscribe', alice, { ...phone, endpoint: `${phone.endpoint}#x` })
    ).json.data as { subscriptionId: string };
    expect(await devicesOf(alice)).toEqual([
      { id: subscriptionId, endpoint: phone.endpoint, device: phone.device },
    ]);
  });

  it('une adresse WNS garde ses échappements en minuscules : la ligne déjà gardée est retrouvée', async () => {
    const [alice, bob] = [await newAccount(owner), await newAccount(owner)];
    const token = randomBytes(12).toString('hex');
    const wns = {
      ...device('Edge · Windows'),
      endpoint: `https://wns2-par02p.notify.windows.com/w/?token=BQYAAAB${token}%2bWz%3d%3d`,
    };
    await owner
      .insertInto('game.push_subscriptions')
      .values({ user_id: alice, endpoint: wns.endpoint, ...device().keys, device: 'Edge' })
      .execute();
    const { subscriptionId } = (await post('subscribe', bob, wns)).json.data as {
      subscriptionId: string;
    };
    const holders = await owner
      .selectFrom('game.push_subscriptions')
      .select(['id', 'user_id', 'endpoint'])
      .where(sql<boolean>`endpoint ilike ${`%${token}%`}`)
      .execute();
    expect(holders).toEqual([{ id: subscriptionId, user_id: bob, endpoint: wns.endpoint }]);
    expect((await eventsOf(alice)).map((event) => event.reason)).toEqual(['replaced']);
  });

  it('se désabonne d’un appareil gardé sous la forme reçue, même non canonique', async () => {
    const alice = await newAccount(owner);
    for (const endpoint of [
      device().endpoint.replace('updates.push', 'UPDATES.Push'),
      `${device().endpoint}#x`,
    ]) {
      const { id } = await owner
        .insertInto('game.push_subscriptions')
        .values({ user_id: alice, endpoint, ...device().keys, device: 'Firefox' })
        .returning('id')
        .executeTakeFirstOrThrow();
      expect((await post('unsubscribe', alice, { endpoint })).json.data).toEqual({ removed: true });
      expect((await eventsOf(alice)).at(-1)).toEqual({
        type: 'PushUnsubscribed',
        subscriptionId: id,
        reason: 'unsubscribed',
      });
    }
    expect(await devicesOf(alice)).toEqual([]);
  });

  it('une erreur de contrainte sur les abonnements n’écrit pas le détail Postgres dans les journaux', async () => {
    const user = await newAccount(owner);
    const phone = { ...device(), device: 'Fire\u2028fox' };
    // Sous un rôle qui passe les règles par ligne, Postgres met la ligne refusée, clés comprises, dans le détail.
    const raw: unknown = await owner
      .insertInto('game.push_subscriptions')
      .values({ user_id: user, endpoint: phone.endpoint, ...phone.keys, device: phone.device })
      .execute()
      .catch((error: unknown) => error);
    expect(raw).toMatchObject({ code: '23514', detail: expect.stringContaining(phone.keys.auth) });
    // La commande réelle, sans son schéma d'entrée : la base, seule, refuse le nom de l'appareil. Sous le rôle de l'API,
    // et sous un rôle qui passe les règles par ligne.
    const unchecked = { ...notificationsSubscribe, input: z.any() };
    for (const connection of [db, owner]) {
      const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      try {
        const { response } = await executeCommand(
          connection,
          unchecked,
          { userId: user, idempotencyKey: randomUUID(), input: phone },
          testConfig,
        );
        expect(response).toMatchObject({ ok: false, error: { code: 'INTERNAL' } });
        // `inspect`, pas `JSON.stringify` : il montre aussi `message` et `stack`, propriétés non énumérables d'une erreur.
        const text = inspect(logged.mock.calls, { depth: null });
        expect(text).toContain('push_subscriptions_device');
        for (const secret of [
          'Failing row',
          'Fire',
          phone.endpoint.split('/').at(-1) ?? '',
          phone.keys.p256dh,
          phone.keys.auth,
        ])
          expect(text).not.toContain(secret);
      } finally {
        logged.mockRestore();
      }
    }
    expect(await devicesOf(user)).toEqual([]);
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
