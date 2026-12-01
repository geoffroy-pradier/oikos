import { randomUUID } from 'node:crypto';
import { createDb, serviceRoleUrl } from '@oikos/db';
import { sql } from 'kysely';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from './app';
import { unlimited } from './rate-limit';
import { createTelemetry } from './telemetry';
import { newAccount, testConfig, testVerifier } from './test-config';

// Correction de la déclaration de naissance par le compte (#750), contre Supabase local : vers un âge plus jeune
// seulement, sans que le mois ni l'année entrent au journal ou dans un événement.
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

type Birth = { year: number; month: number };
async function post(userId: string, input: unknown, key: string = randomUUID()) {
  const res = await app.request('/api/commands/account.correctBirth', {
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
/** Un compte et sa déclaration, posée par le propriétaire comme à la fondation. */
async function declared(birth: Birth | null) {
  const user = await newAccount(owner);
  if (birth)
    await owner
      .insertInto('game.birth_declarations')
      .values({ user_id: user, birth_year: birth.year, birth_month: birth.month })
      .execute();
  return user;
}
const stateOf = (user: string) =>
  owner
    .selectFrom('game.birth_declarations')
    .select(['birth_year as year', 'birth_month as month', 'corrected_at', 'corrected_by'])
    .where('user_id', '=', user)
    .executeTakeFirst();
const logOf = (user: string) =>
  owner
    .selectFrom('game.command_log')
    .select(['id', 'input', 'response', 'error_code'])
    .where('user_id', '=', user)
    .orderBy('id')
    .execute();

describe('account.correctBirth (#750)', () => {
  it('rajeunit la déclaration, datée par la base ; ni le journal ni l’événement ne portent la naissance', async () => {
    const user = await declared({ year: 1990, month: 6 });
    const res = await post(user, { birth: { year: 1990, month: 7 } });
    expect(res).toMatchObject({ status: 200, json: { ok: true } });
    expect(await stateOf(user)).toMatchObject({ year: 1990, month: 7, corrected_by: null });
    expect((await stateOf(user))?.corrected_at).toBeInstanceOf(Date);
    const [log] = await logOf(user);
    expect(log?.input).toEqual({});
    expect(Object.keys((log?.response as { data: object }).data)).toEqual(['correctedAt']);
    const events = await owner
      .selectFrom('game.domain_events')
      .select(['type', 'payload'])
      .where('command_id', '=', log?.id ?? '')
      .execute();
    expect(events).toEqual([{ type: 'BirthCorrected', payload: { userId: user, by: 'account' } }]);
  });

  it('refuse une naissance égale ou plus ancienne, même d’un mois, sans rien changer', async () => {
    const user = await declared({ year: 2000, month: 3 });
    for (const birth of [
      { year: 2000, month: 3 },
      { year: 2000, month: 2 },
      { year: 1999, month: 12 },
      { year: 1950, month: 3 },
    ]) {
      const res = await post(user, { birth });
      expect(res).toMatchObject({ status: 409, json: { error: { code: 'BIRTH_NOT_YOUNGER' } } });
    }
    // Une naissance dans l'avenir n'est pas plus jeune : le contrat la refuse.
    expect((await post(user, { birth: { year: 9999, month: 1 } })).status).toBe(400);
    expect(await stateOf(user)).toMatchObject({ year: 2000, month: 3, corrected_at: null });
    // Un mois plus tard passe, y compris d'une année sur l'autre.
    const december = await declared({ year: 2000, month: 12 });
    expect((await post(december, { birth: { year: 2001, month: 1 } })).status).toBe(200);
  });

  it('un compte sans déclaration (d’avant #750) n’a rien à corriger', async () => {
    const user = await declared(null);
    const res = await post(user, { birth: { year: 2010, month: 1 } });
    expect(res).toMatchObject({ status: 409, json: { error: { code: 'BIRTH_NOT_DECLARED' } } });
    expect(await stateOf(user)).toBeUndefined();
  });

  it('ne corrige que le compte du jeton : un autre compte nommé dans l’entrée est refusé', async () => {
    const [user, other] = [
      await declared({ year: 1990, month: 1 }),
      await declared({ year: 1990, month: 1 }),
    ];
    const res = await post(user, { birth: { year: 2001, month: 1 }, userId: other });
    expect(res).toMatchObject({ status: 400, json: { error: { code: 'VALIDATION_FAILED' } } });
    expect(await stateOf(other)).toMatchObject({ year: 1990, month: 1, corrected_at: null });
    expect(await stateOf(user)).toMatchObject({ year: 1990, month: 1, corrected_at: null });
  });

  it('rejoue une clé sans corriger une seconde fois', async () => {
    const user = await declared({ year: 1990, month: 1 });
    const key = randomUUID();
    const first = await post(user, { birth: { year: 1991, month: 1 } }, key);
    const corrected = (await stateOf(user))?.corrected_at;
    const again = await post(user, { birth: { year: 1991, month: 1 } }, key);
    expect(again).toMatchObject({ status: 200, replayed: 'true', json: first.json });
    expect((await stateOf(user))?.corrected_at).toEqual(corrected);
    expect(await logOf(user)).toHaveLength(1);
  });

  it('sous deux corrections simultanées, la plus tardive l’emporte, jamais un retour en arrière', async () => {
    const user = await declared({ year: 1990, month: 1 });
    const [late, early] = await Promise.all([
      post(user, { birth: { year: 1995, month: 1 } }),
      post(user, { birth: { year: 1992, month: 1 } }),
    ]);
    expect(late.status).toBe(200);
    expect([200, 409]).toContain(early.status);
    expect(await stateOf(user)).toMatchObject({ year: 1995, month: 1 });
  });

  it('reste ouverte à un compte suspendu : rectifier sa donnée n’est pas jouer', async () => {
    const [user, moderator] = [await declared({ year: 1990, month: 1 }), await newAccount(owner)];
    await sql`insert into admin.sanctions (user_id, kind, ends_at, reason, author_id)
      values (${user}, 'suspension', now() + interval '1 day', 'Essai', ${moderator})`.execute(
      owner,
    );
    expect((await post(user, { birth: { year: 1991, month: 1 } })).status).toBe(200);
  });
});
