import { randomUUID } from 'node:crypto';
import {
  createConfigLoader,
  ensureInitialConfig,
  INITIAL_CONFIG,
  type GameConfig,
  type LoadedConfig,
} from '@oikos/config';
import { createDb, serviceRoleUrl } from '@oikos/db';
import { sql } from 'kysely';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  decryptPayload,
  newDevice,
  startFakePushService,
  verifyVapid,
  type Device,
} from '../push/fake-push.fixtures';
import type { PushFetch } from '../push/send';
import { generateVapidKeys } from '../push/vapid';
import { vapidFromPrivateKey } from '../push/webpush';
import { deliverPushes } from './deliver';
import { planPushes } from './plan';

// Envoi aux appareils (#759), contre Supabase local et un service push factice sur 127.0.0.1 : des clés VAPID générées
// pour le test, aucun vrai service push. Chaque test a ses comptes ; les envois des autres tests sont écartés.
const DATABASE_URL =
  process.env['DATABASE_URL'] ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const db = createDb(serviceRoleUrl(DATABASE_URL));
const owner = createDb(DATABASE_URL);
/** Préfixe des chemins de ce passage : la base garde les points d'envoi des passages précédents. */
const RUN = randomUUID().slice(0, 8);
const at = (path: string) => `/${RUN}${path}`;
const vapid = vapidFromPrivateKey(generateVapidKeys().privateKey, 'mailto:x@example.test');
let base: LoadedConfig;
let service: Awaited<ReturnType<typeof startFakePushService>>;
beforeAll(async () => {
  await ensureInitialConfig(db, INITIAL_CONFIG);
  base = await createConfigLoader(db).at(new Date());
  service = await startFakePushService();
});
afterAll(() => Promise.all([db.destroy(), owner.destroy(), service.close()]));
beforeEach(async () => {
  await sql`update game.notifications set push_status = 'skipped' where push_status = 'pending'`.execute(
    owner,
  );
  await sql`update game.push_deliveries set status = 'failed' where status = 'pending'`.execute(
    owner,
  );
});
const config = (notifications: Partial<GameConfig['notifications']>) => ({
  at: async () => ({
    ...base,
    config: { ...base.config, notifications: { ...base.config.notifications, ...notifications } },
  }),
});
/** Prépare puis envoie, avec ces réglages. */
async function run(notifications: Partial<GameConfig['notifications']> = {}) {
  const options = { now: new Date(), config: config(notifications) };
  await planPushes(db, options);
  return deliverPushes(db, { ...options, vapid, fetch: service.fetch });
}

/** Un compte, sa langue et ses appareils (chemin du point d'envoi et clés) ; rend son identifiant. */
async function account(locale: 'fr' | 'en' | null, ...paths: string[]) {
  const id = randomUUID();
  const devices = new Map<string, Device>();
  await sql`insert into auth.users (id, email) values (${id}, ${`${id}@example.test`})`.execute(
    owner,
  );
  if (locale)
    await sql`insert into game.account_locales (user_id, locale) values (${id}, ${locale})`.execute(
      owner,
    );
  for (const path of paths) {
    const device = newDevice();
    devices.set(path, device);
    await sql`insert into game.push_subscriptions (user_id, endpoint, p256dh, auth, device)
      values (${id}, ${path.startsWith('https:') ? `${path}/${RUN}` : `https://fcm.googleapis.com${at(path)}`}, ${device.p256dh},
        ${device.auth}, 'Firefox')`.execute(owner);
  }
  return { id, devices };
}
async function notify(userId: string, type: string, params: object = {}) {
  await sql`insert into game.notifications (user_id, type, event_id, params, created_at)
    values (${userId}, ${type}, ${randomUUID()}, ${JSON.stringify(params)}, clock_timestamp())`.execute(
    owner,
  );
}
/** Charges reçues sur ce chemin, déchiffrées avec les clés de l'appareil, après vérification du jeton VAPID. */
const received = (path: string, device: Device | undefined) =>
  service.received
    .filter((request) => request.path === at(path))
    .map((request) => {
      expect(
        verifyVapid(String(request.headers['authorization']), 'https://fcm.googleapis.com'),
      ).not.toBeNull();
      return JSON.parse(decryptPayload(request.body, device ?? newDevice()).toString()) as Record<
        string,
        string
      >;
    });
const statuses = async (userId: string) =>
  (
    await sql<{
      status: string;
    }>`select d.status || '/' || d.attempts as status from game.push_deliveries d
      join game.notification_pushes p on p.id = d.push_id
      join game.push_subscriptions s on s.id = d.subscription_id where p.user_id = ${userId} order by s.endpoint, d.id`.execute(
      owner,
    )
  ).rows.map((row) => row.status);

describe('envoi aux appareils (#759)', () => {
  it('chaque type part dans la langue du compte ; sans langue choisie, en français', async () => {
    const alice = await account('en', '/a1');
    const bob = await account(null, '/b1');
    await notify(alice.id, 'order_executed', {
      city: 'kalliste',
      good: 'wheat',
      side: 'buy',
      quantity: 3,
      price: 7,
    });
    await notify(alice.id, 'ship_arrived', { city: 'elaia' });
    await notify(alice.id, 'vote_opened', { kind: 'ostracism', city: 'halos' });
    await notify(alice.id, 'liturgy_assigned', { city: 'halos', genre: 'festival', due: 90 });
    await notify(alice.id, 'loan_due', { outstanding: 501, days: 3 });
    await notify(alice.id, 'omen', { days: 2 });
    await notify(bob.id, 'ship_arrived', { city: 'elaia' });
    expect(await run()).toMatchObject({ sent: 7, expired: 0, retry: 0, refused: 0 });
    // Envoyés en parallèle : l'ordre d'arrivée ne compte pas.
    const byType = (a: Record<string, string>, b: Record<string, string>) =>
      String(a['type']).localeCompare(String(b['type']));
    expect(received('/a1', alice.devices.get('/a1')).sort(byType)).toEqual(
      [
        {
          type: 'order_executed',
          title: 'Order executed',
          body: 'Wheat: 3 bought in Kallistè at 7 obols each.',
        },
        { type: 'ship_arrived', title: 'Ship arrived', body: 'Your ship has docked in Elaia.' },
        {
          type: 'vote_opened',
          title: 'Vote open',
          body: 'The assembly of Halos is voting on an ostracism.',
        },
        {
          type: 'liturgy_assigned',
          title: 'Liturgy assigned',
          body: 'Your house is appointed to the festival of Halos: 90 obols.',
        },
        {
          type: 'loan_due',
          title: 'Loan falling due',
          body: 'Your loan falls due in 3 days: 501 obols remain owed.',
        },
        {
          type: 'omen',
          title: 'Omen',
          body: 'An omen weighs on your house: it will come to pass in 2 days.',
        },
      ].sort(byType),
    );
    expect(received('/b1', bob.devices.get('/b1'))).toEqual([
      { type: 'ship_arrived', title: 'Navire arrivé', body: 'Votre navire est à quai à Elaia.' },
    ]);
    expect(await statuses(alice.id)).toEqual(Array.from({ length: 6 }, () => 'sent/1'));
  });

  it('au-delà de `maxPerHour`, un envoi regroupé dit combien il en remplace', async () => {
    const alice = await account('fr', '/g1');
    for (const days of [1, 2, 3]) await notify(alice.id, 'omen', { days });
    expect(await run({ maxPerHour: 1 })).toMatchObject({ sent: 1 });
    expect(received('/g1', alice.devices.get('/g1'))).toEqual([
      { type: 'grouped', title: 'OIKOS', body: '3 nouvelles notifications vous attendent.' },
    ]);
  });

  it('un abonnement expiré (404, 410) est retiré ; les autres appareils reçoivent', async () => {
    const alice = await account('fr', '/e1', '/e2', '/e3');
    service.respond(at('/e1'), 410);
    service.respond(at('/e2'), 404);
    await notify(alice.id, 'omen', { days: 2 });
    expect(await run()).toMatchObject({ sent: 1, expired: 2 });
    const { rows } = await sql<{ endpoint: string }>`select endpoint from game.push_subscriptions
      where user_id = ${alice.id}`.execute(owner);
    expect(rows.map((row) => row.endpoint)).toEqual([`https://fcm.googleapis.com${at('/e3')}`]);
    const events = await sql<{
      reason: string;
    }>`select payload ->> 'reason' as reason from game.domain_events
      where type = 'PushUnsubscribed' and payload ->> 'userId' = ${alice.id}`.execute(owner);
    expect(events.rows.map((row) => row.reason)).toEqual(['expired', 'expired']);
    expect(await statuses(alice.id)).toEqual(['sent/1']);
  });

  it('un service indisponible est retenté plus tard, au plus `maxAttempts` fois', async () => {
    const alice = await account('fr', '/r1', '/r2');
    service.respond(at('/r1'), 503, 201);
    service.respond(at('/r2'), 503, 429, 500);
    await notify(alice.id, 'omen', { days: 2 });
    const settings = { maxAttempts: 2, retrySeconds: 60 };
    expect(await run(settings)).toMatchObject({ retry: 2 });
    // Le prochain essai n'est pas échu : rien ne part.
    expect(await run(settings)).toMatchObject({ sent: 0, retry: 0 });
    await sql`update game.push_deliveries set next_attempt_at = now() - interval '1 second'
      where push_id in (select id from game.notification_pushes where user_id = ${alice.id})`.execute(
      owner,
    );
    expect(await run(settings)).toMatchObject({ sent: 1, retry: 1 });
    expect(await statuses(alice.id)).toEqual(['sent/2', 'failed/2']);
    expect(received('/r1', alice.devices.get('/r1'))).toHaveLength(2);
  });

  it('rien ne part vers un service non admis, ni pour un type coupé depuis la préparation', async () => {
    const alice = await account('fr', 'https://push.evil.example/x');
    const bob = await account('fr', '/c1');
    await notify(alice.id, 'omen', { days: 2 });
    await notify(bob.id, 'ship_arrived', { city: 'elaia' });
    const before = service.received.length;
    await planPushes(db, { now: new Date(), config: config({}) });
    await sql`insert into game.notification_preferences (user_id, type, enabled) values (${bob.id}, 'ship_arrived', false)`.execute(
      owner,
    );
    expect(await run()).toMatchObject({ sent: 0, refused: 2 });
    expect(service.received.length).toBe(before);
    expect([...(await statuses(alice.id)), ...(await statuses(bob.id))]).toEqual([
      'refused/1',
      'refused/1',
    ]);
  });

  it('rien ne part vers un compte suspendu ou exclu entre la préparation et l’envoi', async () => {
    const carole = await account('fr', '/s1');
    const daphne = await account('fr', '/s2');
    const moderator = await account(null);
    await notify(carole.id, 'omen', { days: 2 });
    await notify(daphne.id, 'omen', { days: 2 });
    await planPushes(db, { now: new Date(), config: config({}) });
    await sql`insert into admin.sanctions (user_id, kind, reason, author_id, validated_by, starts_at, ends_at) values
      (${carole.id}, 'suspension', 'Spam', ${moderator.id}, null, now(), now() + interval '1 day'),
      (${daphne.id}, 'ban', 'Fraude', ${moderator.id}, ${carole.id}, now(), null)`.execute(owner);
    const before = service.received.length;
    expect(await run()).toMatchObject({ sent: 0, refused: 2 });
    expect(service.received.length).toBe(before);
    expect([...(await statuses(carole.id)), ...(await statuses(daphne.id))]).toEqual([
      'refused/1',
      'refused/1',
    ]);
  });

  it('un envoi qui ne se compose pas est refusé sans arrêter les autres', async () => {
    const alice = await account('fr', '/x1');
    const bob = await account('fr', '/x2');
    await notify(alice.id, 'vote_opened', { kind: 'referendum', city: 'halos' });
    await notify(bob.id, 'ship_arrived', { city: 'elaia' });
    expect(await run()).toMatchObject({ sent: 1, rejected: 1 });
    expect([...(await statuses(alice.id)), ...(await statuses(bob.id))]).toEqual([
      'failed/1',
      'sent/1',
    ]);
  });

  it('deux moteurs : chaque envoi part une fois, avant l’échéance de sa réservation, par lots bornés', async () => {
    const paths = Array.from({ length: 25 }, (_, index) => `/p${index}`);
    const alice = await account('fr', ...paths);
    await notify(alice.id, 'omen', { days: 2 });
    await planPushes(db, { now: new Date(), config: config({}) });
    let [inFlight, most] = [0, 0];
    const checks: boolean[] = [];
    const slow: PushFetch = async (url, init) => {
      inFlight += 1;
      most = Math.max(most, inFlight);
      // Réservé avant son échéance, et au plus deux lots (un par moteur) réservés sans issue notée.
      const { rows } = await sql<{ ok: boolean }>`select d.next_attempt_at > clock_timestamp()
          and (select count(*) from game.push_deliveries x where x.push_id = d.push_id
            and x.status = 'pending' and x.attempts > 0) <= 20 as ok
        from game.push_deliveries d join game.push_subscriptions s on s.id = d.subscription_id
        where s.endpoint = ${url}`.execute(owner);
      checks.push(rows[0]?.ok === true);
      await new Promise((resolve) => setTimeout(resolve, 30));
      inFlight -= 1;
      return service.fetch(url, init);
    };
    const options = { now: new Date(), config: config({}), vapid, fetch: slow };
    const [first, second] = await Promise.all([
      deliverPushes(db, options),
      deliverPushes(db, options),
    ]);
    expect((first?.sent ?? 0) + (second?.sent ?? 0)).toBe(25);
    expect(checks).toEqual(paths.map(() => true));
    expect(most).toBeLessThanOrEqual(20);
    for (const path of paths) expect(received(path, alice.devices.get(path))).toHaveLength(1);
    expect(new Set(await statuses(alice.id))).toEqual(new Set(['sent/1']));
  });
});
