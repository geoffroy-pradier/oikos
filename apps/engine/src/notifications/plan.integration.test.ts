import { randomUUID } from 'node:crypto';
import {
  createConfigLoader,
  ensureInitialConfig,
  INITIAL_CONFIG,
  type LoadedConfig,
} from '@oikos/config';
import { createDb, serviceRoleUrl } from '@oikos/db';
import { sql } from 'kysely';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { newDevice } from '../push/fake-push.fixtures';
import { planPushes } from './plan';

// Préparation des envois (#759), contre Supabase local : chaque test a ses comptes, leurs appareils et leurs
// notifications à pousser ; celles des autres tests sont écartées avant lui.
const DATABASE_URL =
  process.env['DATABASE_URL'] ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const db = createDb(serviceRoleUrl(DATABASE_URL));
const owner = createDb(DATABASE_URL);
let base: LoadedConfig;
beforeAll(async () => {
  await ensureInitialConfig(db, INITIAL_CONFIG);
  base = await createConfigLoader(db).at(new Date());
});
afterAll(() => Promise.all([db.destroy(), owner.destroy()]));
beforeEach(async () => {
  await sql`update game.notifications set push_status = 'skipped' where push_status = 'pending'`.execute(
    owner,
  );
});
const plan = (maxPerHour = 6) =>
  planPushes(db, {
    now: new Date(),
    config: {
      at: async () => ({
        ...base,
        config: { ...base.config, notifications: { ...base.config.notifications, maxPerHour } },
      }),
    },
  });

/** Un compte et ses appareils ; rend son identifiant. */
async function account(devices: number) {
  const id = randomUUID();
  await sql`insert into auth.users (id, email) values (${id}, ${`${id}@example.test`})`.execute(
    owner,
  );
  for (let index = 0; index < devices; index += 1) {
    const { p256dh, auth } = newDevice();
    await sql`insert into game.push_subscriptions (user_id, endpoint, p256dh, auth, device)
      values (${id}, ${`https://fcm.googleapis.com/fcm/send/${randomUUID()}`}, ${p256dh}, ${auth}, 'Firefox')`.execute(
      owner,
    );
  }
  return id;
}
/** Notifications à pousser, dans l'ordre donné. */
async function notify(userId: string, ...types: string[]) {
  for (const type of types)
    await sql`insert into game.notifications (user_id, type, event_id, params, created_at)
      values (${userId}, ${type}, ${randomUUID()}, '{}', clock_timestamp())`.execute(owner);
}
/** État des notifications d'un compte, dans l'ordre : `type:état/taille de l'envoi`. */
async function states(userId: string) {
  const { rows } = await sql<{ line: string }>`select n.type || ':' || n.push_status
      || coalesce('/' || p.notifications, '') as line
    from game.notifications n left join game.notification_pushes p on p.id = n.push_id
    where n.user_id = ${userId} order by n.created_at, n.id`.execute(owner);
  return rows.map((row) => row.line);
}
const deliveries = async (userId: string) =>
  Number(
    (
      await sql<{ n: string }>`select count(*) as n from game.push_deliveries d
        join game.notification_pushes p on p.id = d.push_id where p.user_id = ${userId}`.execute(
        owner,
      )
    ).rows[0]?.n,
  );

describe('préparation des envois (#759)', () => {
  it('rien ne part pour un type coupé, un compte sans appareil, suspendu ou exclu', async () => {
    const [alice, bob, carole, daphne, eole, moderator] = [
      await account(2),
      await account(0),
      await account(1),
      await account(1),
      await account(1),
      await account(0),
    ];
    await sql`insert into game.notification_preferences (user_id, type, enabled)
      values (${alice}, 'order_executed', false), (${alice}, 'omen', true)`.execute(owner);
    await sql`insert into admin.sanctions (user_id, kind, reason, author_id, validated_by, starts_at, ends_at) values
      (${carole}, 'suspension', 'Spam', ${moderator}, null, now(), now() + interval '1 day'),
      (${daphne}, 'ban', 'Fraude', ${moderator}, ${alice}, now(), null),
      (${eole}, 'suspension', 'Spam', ${moderator}, null, now() - interval '2 days', now() - interval '1 day')`.execute(
      owner,
    );
    for (const user of [alice, bob, carole, daphne, eole])
      await notify(user, 'order_executed', 'omen');
    expect(await plan()).toEqual({ pushes: 3, grouped: 0, skipped: 7 });
    expect(await states(alice)).toEqual(['order_executed:skipped', 'omen:pushed/1']);
    expect(await states(bob)).toEqual(['order_executed:skipped', 'omen:skipped']);
    expect(await states(carole)).toEqual(['order_executed:skipped', 'omen:skipped']);
    expect(await states(daphne)).toEqual(['order_executed:skipped', 'omen:skipped']);
    // Une suspension finie ne retient plus rien.
    expect(await states(eole)).toEqual(['order_executed:pushed/1', 'omen:pushed/1']);
    // Un envoi part vers chaque appareil du compte.
    expect(await deliveries(alice)).toBe(2);
    expect(await deliveries(eole)).toBe(2);
    // Écartée, une notification ne repart jamais, même si son type est rétabli.
    await sql`update game.notification_preferences set enabled = true where user_id = ${alice}`.execute(
      owner,
    );
    expect(await plan()).toEqual({ pushes: 0, grouped: 0, skipped: 0 });
  });

  it('au plus `maxPerHour` envois par compte et par heure ; le reste part regroupé, puis attend', async () => {
    const alice = await account(1);
    const bob = await account(1);
    await notify(alice, 'omen', 'loan_due');
    expect(await plan(3)).toMatchObject({ pushes: 2, grouped: 0 });
    // Un seul envoi permis dans l'heure : il regroupe les cinq.
    await notify(alice, 'order_executed', 'order_executed', 'ship_arrived', 'vote_opened', 'omen');
    await notify(bob, 'ship_arrived');
    expect(await plan(3)).toEqual({ pushes: 2, grouped: 1, skipped: 0 });
    expect((await states(alice)).slice(2)).toEqual([
      'order_executed:pushed/5',
      'order_executed:pushed/5',
      'ship_arrived:pushed/5',
      'vote_opened:pushed/5',
      'omen:pushed/5',
    ]);
    expect(await states(bob)).toEqual(['ship_arrived:pushed/1']);
    // Plus aucun envoi permis : elles attendent l'heure suivante.
    await notify(alice, 'omen', 'ship_arrived');
    expect(await plan(3)).toEqual({ pushes: 0, grouped: 0, skipped: 0 });
    expect((await states(alice)).slice(7)).toEqual(['omen:pending', 'ship_arrived:pending']);
    await sql`update game.notification_pushes set created_at = created_at - interval '61 minutes'
      where user_id = ${alice}`.execute(owner);
    expect(await plan(3)).toEqual({ pushes: 2, grouped: 0, skipped: 0 });
    expect(await deliveries(alice)).toBe(5);
  });

  it('deux passages concurrents ne poussent chaque notification qu’une fois', async () => {
    const alice = await account(2);
    await notify(alice, 'omen', 'ship_arrived', 'loan_due');
    const [first, second] = await Promise.all([plan(), plan()]);
    expect((first?.pushes ?? 0) + (second?.pushes ?? 0)).toBe(3);
    expect(await states(alice)).toEqual([
      'omen:pushed/1',
      'ship_arrived:pushed/1',
      'loan_due:pushed/1',
    ]);
    expect(await deliveries(alice)).toBe(6);
  });
});
