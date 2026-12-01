import { randomUUID } from 'node:crypto';
import { createDb, serviceRoleUrl } from '@oikos/db';
import { sql } from 'kysely';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from './app';
import { unlimited } from './rate-limit';
import { createTelemetry } from './telemetry';
import { newAccount, testConfig, testVerifier } from './test-config';

// Langue du compte (#756), contre Supabase local : posée au premier choix, changée ensuite, un événement par
// changement réel, même sous des envois simultanés.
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

async function post(userId: string, input: unknown, key: string = randomUUID()) {
  const res = await app.request('/api/commands/account.setLocale', {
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
    json: (await res.json()) as { ok: boolean; data?: unknown; error?: { code: string } },
  };
}
const localeOf = async (user: string) =>
  (
    await owner
      .selectFrom('game.account_locales')
      .select('locale')
      .where('user_id', '=', user)
      .executeTakeFirst()
  )?.locale ?? null;
/** Événements `AccountLocaleSet` du compte, dans l'ordre d'émission. */
const eventsOf = async (user: string) =>
  (
    await sql<{ locale: string }>`select payload->>'locale' as locale from game.domain_events
      where type = 'AccountLocaleSet' and payload->>'userId' = ${user} order by seq`.execute(owner)
  ).rows.map((row) => row.locale);

describe('account.setLocale (#756)', () => {
  it('pose la langue au premier choix, la change ensuite ; un événement par changement réel', async () => {
    const user = await newAccount(owner);
    expect(await localeOf(user)).toBeNull();
    expect(await post(user, { locale: 'en' })).toMatchObject({
      status: 200,
      json: { ok: true, data: { locale: 'en' } },
    });
    expect(await localeOf(user)).toBe('en');
    // La même langue, sous une autre clé : rien ne change, aucun événement.
    expect((await post(user, { locale: 'en' })).status).toBe(200);
    expect(await post(user, { locale: 'fr' })).toMatchObject({
      status: 200,
      json: { data: { locale: 'fr' } },
    });
    expect(await localeOf(user)).toBe('fr');
    expect(await eventsOf(user)).toEqual(['en', 'fr']);
    const [event] = (
      await owner
        .selectFrom('game.domain_events')
        .select('payload')
        .where('type', '=', 'AccountLocaleSet')
        .where(sql<boolean>`payload->>'userId' = ${user}`)
        .orderBy('seq')
        .execute()
    ).map((row) => row.payload);
    expect(event).toEqual({ userId: user, locale: 'en' });
  });

  it('ne touche qu’au compte du jeton : aucune entrée ne désigne un autre compte', async () => {
    const [alice, bob] = [await newAccount(owner), await newAccount(owner)];
    await post(bob, { locale: 'fr' });
    await post(alice, { locale: 'en' });
    const smuggled = await post(alice, { locale: 'en', userId: bob });
    expect(smuggled).toMatchObject({ status: 400, json: { error: { code: 'VALIDATION_FAILED' } } });
    expect([await localeOf(alice), await localeOf(bob)]).toEqual(['en', 'fr']);
  });

  it('refuse toute autre langue que le français et l’anglais, sans rien écrire', async () => {
    const user = await newAccount(owner);
    for (const locale of ['de', 'EN', 'en-GB', '', null, 1]) {
      const res = await post(user, { locale });
      expect(res).toMatchObject({ status: 400, json: { error: { code: 'VALIDATION_FAILED' } } });
    }
    expect((await post(user, {})).status).toBe(400);
    expect(await localeOf(user)).toBeNull();
    expect(await eventsOf(user)).toEqual([]);
  });

  it('rejoue une clé sans second effet, et refuse la même clé pour une autre langue', async () => {
    const user = await newAccount(owner);
    const key = randomUUID();
    expect((await post(user, { locale: 'en' }, key)).replayed).toBe('false');
    await post(user, { locale: 'fr' });
    const replay = await post(user, { locale: 'en' }, key);
    expect(replay).toMatchObject({
      status: 200,
      replayed: 'true',
      json: { data: { locale: 'en' } },
    });
    // Le rejeu ne repose pas l'anglais : la langue reste celle choisie depuis.
    expect(await localeOf(user)).toBe('fr');
    const reused = await post(user, { locale: 'fr' }, key);
    expect(reused).toMatchObject({ json: { error: { code: 'IDEMPOTENCY_KEY_REUSED' } } });
    expect(await eventsOf(user)).toEqual(['en', 'fr']);
  });

  it('reste ouverte à un compte suspendu : choisir sa langue n’est pas jouer', async () => {
    const [user, author] = [await newAccount(owner), await newAccount(owner)];
    await sql`insert into admin.sanctions (user_id, kind, starts_at, ends_at, reason, author_id)
      values (${user}, 'suspension', now() - interval '1 minute', now() + interval '1 hour', 'Essai', ${author})`.execute(
      owner,
    );
    // La sanction est bien en vigueur : une commande de jeu est refusée.
    const rename = await app.request('/api/commands/house.rename', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'Idempotency-Key': randomUUID(),
        authorization: `Bearer ${user}`,
      },
      body: JSON.stringify({ name: 'Alcméonides' }),
    });
    expect(await rename.json()).toMatchObject({ error: { code: 'SUSPENDED' } });
    expect((await post(user, { locale: 'en' })).status).toBe(200);
    expect(await localeOf(user)).toBe('en');
  });

  it('sous des envois simultanés, une seule ligne, et un événement par changement réel', async () => {
    const same = await newAccount(owner);
    const results = await Promise.all(
      Array.from({ length: 8 }, () => post(same, { locale: 'en' })),
    );
    expect(results.map((result) => result.status)).toEqual(Array(8).fill(200));
    expect(await eventsOf(same)).toEqual(['en']);

    const mixed = await newAccount(owner);
    const locales = Array.from({ length: 10 }, (_, index) => (index % 3 === 0 ? 'fr' : 'en'));
    const answers = await Promise.all(locales.map((locale) => post(mixed, { locale })));
    expect(answers.map((answer) => answer.status)).toEqual(Array(10).fill(200));
    const events = await eventsOf(mixed);
    // Deux événements qui se suivent disent deux langues différentes ; le dernier dit la langue gardée.
    expect(events.length).toBeGreaterThanOrEqual(1);
    expect(events.every((locale, index) => index === 0 || locale !== events[index - 1])).toBe(true);
    expect(events.at(-1)).toBe(await localeOf(mixed));
    const [{ count }] = (
      await sql<{
        count: string;
      }>`select count(*) from game.account_locales where user_id = ${mixed}`.execute(owner)
    ).rows as [{ count: string }];
    expect(Number(count)).toBe(1);
  });
});
