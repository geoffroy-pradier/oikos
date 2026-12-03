import { randomUUID } from 'node:crypto';
import { AGE_RULES } from '@oikos/config';
import { createDb, serviceRoleUrl } from '@oikos/db';
import { localTime } from '@oikos/sim';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from './app';
import { unlimited } from './rate-limit';
import { createTelemetry } from './telemetry';
import { newAccount, TEST_CONFIG, testConfig, testVerifier } from './test-config';

// Déclaration de naissance hors de la fondation (#1319), contre Supabase local : un compte sans déclaration en fait une,
// une seule fois, aux bornes de la fondation, sans que le mois ni l'année entrent au journal ou dans un événement.
const DATABASE_URL =
  process.env['DATABASE_URL'] ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const CITY_ID = '01900000-0000-7000-8000-000000000101';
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
type Answer = { ok: boolean; data?: unknown; error?: { code: string; fields?: string[] } };
async function command(name: string, userId: string, input: unknown, key: string = randomUUID()) {
  const res = await app.request(`/api/commands/${name}`, {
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
    json: (await res.json()) as Answer,
  };
}
const declare = (userId: string, input: unknown, key?: string) =>
  command('account.declareBirth', userId, input, key);
const stateOf = (user: string) =>
  owner
    .selectFrom('game.birth_declarations')
    .select(['birth_year as year', 'birth_month as month', 'corrected_at'])
    .where('user_id', '=', user)
    .execute();
const logOf = (user: string) =>
  owner
    .selectFrom('game.command_log')
    .select(['id', 'input', 'response', 'error_code'])
    .where('user_id', '=', user)
    .orderBy('id')
    .execute();
const eventsOf = (commandId: string) =>
  owner
    .selectFrom('game.domain_events')
    .select(['type', 'payload'])
    .where('command_id', '=', commandId)
    .execute();

/** Mois en cours dans le fuseau du jeu, lu sur l'horloge de la base, et un décalage de mois depuis lui. */
let today: Birth;
const monthsBefore = (years: number, months: number): Birth => {
  const rank = (today.year - years) * 12 + (today.month - 1) - months;
  return { year: Math.floor(rank / 12), month: (rank % 12) + 1 };
};
beforeAll(async () => {
  const [clock] = (await sql<{ now: Date }>`select now() as now`.execute(owner)).rows;
  today = localTime(clock?.now ?? new Date(), TEST_CONFIG.config.clock.timezone);
});
const minimum = AGE_RULES.minimumAge;

describe('account.declareBirth (#1319)', () => {
  it('déclare la naissance d’un compte qui n’en a pas ; ni le journal, ni la réponse, ni l’événement ne la portent', async () => {
    const user = await newAccount(owner);
    const birth = monthsBefore(minimum, 1);
    const res = await declare(user, { birth });
    expect(res).toMatchObject({ status: 200, json: { ok: true } });
    expect(await stateOf(user)).toEqual([{ ...birth, corrected_at: null }]);
    const [log] = await logOf(user);
    expect(log?.input).toEqual({});
    expect(Object.keys((log?.response as { data: object }).data)).toEqual(['declaredAt']);
    expect(JSON.stringify(log?.response)).not.toContain(String(birth.year));
    expect(await eventsOf(log?.id ?? '')).toEqual([
      { type: 'BirthDeclared', payload: { userId: user } },
    ]);
  });

  it('refuse un compte qui n’a pas quinze ans révolus (`TOO_YOUNG`), dès le mois des quinze ans, sans rien enregistrer', async () => {
    const user = await newAccount(owner);
    for (const birth of [
      monthsBefore(minimum, 0),
      monthsBefore(minimum - 1, 0),
      monthsBefore(0, 0),
    ])
      expect(await declare(user, { birth })).toMatchObject({
        status: 409,
        json: { error: { code: 'TOO_YOUNG' } },
      });
    expect(await stateOf(user)).toEqual([]);
    // Le refus garde le code, qui dit une tranche d'âge, mais ni le mois ni l'année.
    const logs = await logOf(user);
    expect(logs.map((log) => [log.error_code, log.input])).toEqual(
      Array.from({ length: 3 }, () => ['TOO_YOUNG', {}]),
    );
  });

  it('refuse une naissance dans l’avenir, et un mois ou une année hors bornes', async () => {
    const user = await newAccount(owner);
    for (const [birth, field] of [
      [monthsBefore(0, -2), 'birth'],
      [{ year: 9999, month: 1 }, 'birth'],
      [{ year: 1990, month: 13 }, 'birth.month'],
      [{ year: 1899, month: 6 }, 'birth.year'],
      [{ year: 1990, month: 6, day: 12 }, 'birth'],
    ] as const) {
      const res = await declare(user, { birth });
      expect(res).toMatchObject({ status: 400, json: { error: { code: 'VALIDATION_FAILED' } } });
      expect(res.json.error?.fields).toContain(field);
    }
    expect((await declare(user, {})).json.error?.fields).toEqual(['birth']);
    expect(await stateOf(user)).toEqual([]);
  });

  it('refuse une seconde déclaration (`BIRTH_ALREADY_DECLARED`) : elle ne remplace pas la première, plus jeune ou plus âgée', async () => {
    const user = await newAccount(owner);
    const first = monthsBefore(20, 0);
    expect((await declare(user, { birth: first })).status).toBe(200);
    for (const birth of [monthsBefore(40, 0), monthsBefore(16, 0), first])
      expect(await declare(user, { birth })).toMatchObject({
        status: 409,
        json: { error: { code: 'BIRTH_ALREADY_DECLARED' } },
      });
    expect(await stateOf(user)).toEqual([{ ...first, corrected_at: null }]);
  });

  it('refuse un compte dont la fondation a déjà déclaré la naissance', async () => {
    const user = await newAccount(owner);
    const suffix = [...randomUUID().replace(/[^a-f]/g, '')].slice(0, 6).join('');
    const founded = await command('house.create', user, {
      cityId: CITY_ID,
      name: `Déclarée ${suffix}`,
      blazon: { shape: 'hoplon', tincture: 'aegean', emblem: 'owl' },
      birth: monthsBefore(30, 0),
    });
    expect(founded.status).toBe(200);
    const res = await declare(user, { birth: monthsBefore(50, 0) });
    expect(res.json.error?.code).toBe('BIRTH_ALREADY_DECLARED');
    expect(await stateOf(user)).toEqual([{ ...monthsBefore(30, 0), corrected_at: null }]);
  });

  it('ne déclare que pour le compte du jeton : un autre compte nommé dans l’entrée est refusé', async () => {
    const [user, other] = [await newAccount(owner), await newAccount(owner)];
    const res = await declare(user, { birth: monthsBefore(30, 0), userId: other });
    expect(res).toMatchObject({ status: 400, json: { error: { code: 'VALIDATION_FAILED' } } });
    expect([await stateOf(user), await stateOf(other)]).toEqual([[], []]);
  });

  it('rejoue une clé sans déclarer une seconde fois ; la naissance ne compte pas dans la comparaison des entrées', async () => {
    const user = await newAccount(owner);
    const key = randomUUID();
    const input = { birth: monthsBefore(30, 0) };
    const first = await declare(user, input, key);
    expect(first).toMatchObject({ status: 200, replayed: 'false' });
    expect(await declare(user, input, key)).toMatchObject({
      status: 200,
      replayed: 'true',
      json: first.json,
    });
    // Une autre naissance sous la même clé rend la première réponse : le journal ne la connaît pas.
    const other = await declare(user, { birth: monthsBefore(60, 0) }, key);
    expect(other).toMatchObject({ status: 200, replayed: 'true', json: first.json });
    expect(await stateOf(user)).toEqual([{ ...input.birth, corrected_at: null }]);
    expect((await logOf(user)).map((log) => log.input)).toEqual([{}]);
  });

  it('sous deux déclarations simultanées, une seule est gardée, et l’autre est refusée', async () => {
    for (let round = 0; round < 5; round += 1) {
      const user = await newAccount(owner);
      const births = [monthsBefore(20, 2), monthsBefore(40, 5)];
      const results = await Promise.all(births.map((birth) => declare(user, { birth })));
      expect(results.map((res) => res.status).sort()).toEqual([200, 409]);
      expect(results.find((res) => res.status === 409)?.json.error?.code).toBe(
        'BIRTH_ALREADY_DECLARED',
      );
      const winner = births[results.findIndex((res) => res.status === 200)];
      expect(await stateOf(user)).toEqual([{ ...winner, corrected_at: null }]);
      const events = await owner
        .selectFrom('game.domain_events')
        .select('type')
        .where('type', '=', 'BirthDeclared')
        .where(sql<string>`payload->>'userId'`, '=', user)
        .execute();
      expect(events).toHaveLength(1);
    }
  });

  it('une déclaration et une fondation simultanées gardent une seule déclaration, et la maison est fondée', async () => {
    const user = await newAccount(owner);
    const suffix = [...randomUUID().replace(/[^a-f]/g, '')].slice(0, 6).join('');
    const [declared, founded] = await Promise.all([
      declare(user, { birth: monthsBefore(25, 0) }),
      command('house.create', user, {
        cityId: CITY_ID,
        name: `Simultanée ${suffix}`,
        blazon: { shape: 'pelte', tincture: 'ochre', emblem: 'olive' },
        birth: monthsBefore(35, 0),
      }),
    ]);
    expect(founded.status).toBe(200);
    expect([200, 409]).toContain(declared.status);
    const state = await stateOf(user);
    expect(state).toHaveLength(1);
    expect(state[0]).toEqual({
      ...(declared.status === 200 ? monthsBefore(25, 0) : monthsBefore(35, 0)),
      corrected_at: null,
    });
  });

  it('reste ouverte à un compte suspendu : déclarer sa donnée n’est pas jouer', async () => {
    const [user, moderator] = [await newAccount(owner), await newAccount(owner)];
    await sql`insert into admin.sanctions (user_id, kind, ends_at, reason, author_id)
      values (${user}, 'suspension', now() + interval '1 day', 'Essai', ${moderator})`.execute(
      owner,
    );
    expect((await declare(user, { birth: monthsBefore(30, 0) })).status).toBe(200);
    expect(await stateOf(user)).toHaveLength(1);
  });

  it('une déclaration faite se corrige ensuite vers un âge plus jeune, pas plus âgé', async () => {
    const user = await newAccount(owner);
    expect((await declare(user, { birth: { year: 1990, month: 6 } })).status).toBe(200);
    const older = await command('account.correctBirth', user, { birth: { year: 1990, month: 5 } });
    expect(older.json.error?.code).toBe('BIRTH_NOT_YOUNGER');
    const younger = await command('account.correctBirth', user, {
      birth: { year: 1990, month: 7 },
    });
    expect(younger.status).toBe(200);
    expect(await stateOf(user)).toMatchObject([{ year: 1990, month: 7 }]);
  });
});
