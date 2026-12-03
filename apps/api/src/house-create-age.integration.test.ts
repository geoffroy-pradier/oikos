import { createHash, randomUUID } from 'node:crypto';
import { AGE_RULES } from '@oikos/config';
import { createDb, serviceRoleUrl } from '@oikos/db';
import { localTime } from '@oikos/sim';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from './app';
import { unlimited } from './rate-limit';
import { canonicalJson, journalInput } from './registry';
import { createTelemetry } from './telemetry';
import { newAccount, TEST_CONFIG, testConfig, testVerifier } from './test-config';

// Âge déclaré à la fondation (#750), contre Supabase local : quinze ans révolus au jour de la commande, dans le fuseau du
// jeu ; la déclaration n'entre ni au journal des commandes ni dans un événement.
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

const suffix = [...randomUUID().replace(/[^a-f]/g, '')].slice(0, 6).join('');
const blazon = { shape: 'hoplon', tincture: 'aegean', emblem: 'owl' };
type Birth = { year: number; month: number };
const body = (name: string, birth?: Birth) => ({ cityId: CITY_ID, name, blazon, birth });

async function post(userId: string, input: unknown, key: string = randomUUID()) {
  const res = await app.request('/api/commands/house.create', {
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
    json: (await res.json()) as { ok: boolean; error?: { code: string; fields?: string[] } },
  };
}

const declarationOf = async (userId: string) =>
  (
    await owner
      .selectFrom('game.birth_declarations')
      .select(['birth_year as year', 'birth_month as month'])
      .where('user_id', '=', userId)
      .execute()
  ).map((row) => ({ year: row.year, month: row.month }));
const housesOf = (userId: string) =>
  owner.selectFrom('game.houses').select('id').where('user_id', '=', userId).execute();
const logOf = (userId: string) =>
  owner
    .selectFrom('game.command_log')
    .select(['id', 'input', 'response', 'error_code'])
    .where('user_id', '=', userId)
    .orderBy('id')
    .execute();
/** Ce que le journal garde d'une entrée de `house.create` : taille et empreinte de l'entrée sans sa naissance. */
const redacted = (input: unknown) => {
  const canonical = canonicalJson(journalInput(input, ['birth']));
  const sha256 = createHash('sha256').update(canonical).digest('hex');
  return { redacted: true, bytes: Buffer.byteLength(canonical), sha256 };
};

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

describe('house.create : âge déclaré (#750)', () => {
  const minimum = AGE_RULES.minimumAge;

  it('refuse un compte né il y a quinze ans ce mois-ci (`TOO_YOUNG`), sans rien enregistrer', async () => {
    const user = await newAccount(owner);
    const input = body(`Cadette ${suffix}`, monthsBefore(minimum, 0));
    const res = await post(user, input);
    expect(res).toMatchObject({ status: 409, json: { ok: false, error: { code: 'TOO_YOUNG' } } });
    expect([await housesOf(user), await declarationOf(user)]).toEqual([[], []]);
    const [log] = await logOf(user);
    expect(log).toMatchObject({ error_code: 'TOO_YOUNG', input: redacted(input) });
    expect(JSON.stringify(log?.response)).not.toMatch(/birth|year|month/);
  });

  it('refuse une naissance dans l’avenir, et un mois ou une année hors bornes', async () => {
    const user = await newAccount(owner);
    // Né ce mois-ci : le contrat l'admet, l'âge le refuse.
    const newborn = await post(user, body(`Future ${suffix}`, monthsBefore(0, 0)));
    expect(newborn.json.error?.code).toBe('TOO_YOUNG');
    for (const [birth, field] of [
      // Au-delà du mois en cours, même au fuseau le plus avancé : refusé par le contrat.
      [monthsBefore(0, -2), 'birth'],
      [{ year: 9999, month: 1 }, 'birth'],
      [{ year: 1990, month: 13 }, 'birth.month'],
      [{ year: 1990, month: 0 }, 'birth.month'],
      [{ year: 1899, month: 6 }, 'birth.year'],
      [{ year: 1990.5, month: 6 }, 'birth.year'],
      [{ year: 1990, month: 6, day: 12 }, 'birth'],
    ] as const) {
      const res = await post(user, body(`Bornes ${suffix}`, birth as Birth));
      expect(res.json).toMatchObject({ ok: false, error: { code: 'VALIDATION_FAILED' } });
      expect(res.json.error?.fields).toContain(field);
    }
    expect([await housesOf(user), await declarationOf(user)]).toEqual([[], []]);
  });

  it('fonde la maison d’un compte qui a quinze ans révolus depuis le premier du mois, et garde sa déclaration', async () => {
    const user = await newAccount(owner);
    const birth = monthsBefore(minimum, 1);
    const input = body(`Aînée ${suffix}`, birth);
    const res = await post(user, input);
    expect(res).toMatchObject({ status: 200, json: { ok: true } });
    expect(await housesOf(user)).toHaveLength(1);
    expect(await declarationOf(user)).toEqual([birth]);
    // Ni le journal (entrée, réponse) ni l'événement ne portent la naissance.
    const [log] = await logOf(user);
    expect(log?.input).toEqual(redacted(input));
    expect(Object.keys((log?.response as { data: object }).data).sort()).toEqual([
      'citizenshipStatus',
      'cityId',
      'houseId',
      'name',
      'worldId',
    ]);
    const events = await owner
      .selectFrom('game.domain_events')
      .select(['type', 'payload'])
      .where('command_id', '=', log?.id ?? '')
      .execute();
    expect(
      events.map((event) => [event.type, Object.keys(event.payload as object).sort()]),
    ).toEqual([['HouseFounded', ['cityId', 'houseId', 'name', 'worldId']]]);
  });

  it('rejoue une clé sans la refaire ; la naissance ne compte pas dans la comparaison des entrées', async () => {
    const user = await newAccount(owner);
    const key = randomUUID();
    const input = body(`Rejouée ${suffix}`, monthsBefore(30, 0));
    const first = await post(user, input, key);
    expect(first).toMatchObject({ status: 200, replayed: 'false' });
    const again = await post(user, input, key);
    expect(again).toMatchObject({ status: 200, replayed: 'true', json: first.json });
    // Une autre naissance sous la même clé rend la première réponse : le journal ne la connaît pas.
    const other = await post(user, { ...input, birth: monthsBefore(minimum, 0) }, key);
    expect(other).toMatchObject({ status: 200, replayed: 'true', json: first.json });
    const renamed = await post(user, { ...input, name: `Autre ${suffix}` }, key);
    expect(renamed.json.error?.code).toBe('IDEMPOTENCY_KEY_REUSED');
    expect(await declarationOf(user)).toEqual([monthsBefore(30, 0)]);
    expect(await logOf(user)).toHaveLength(1);
  });

  it('sous deux fondations simultanées, une seule maison et une seule déclaration, celle de la maison fondée', async () => {
    const user = await newAccount(owner);
    const inputs = [
      body(`Jumelle un ${suffix}`, monthsBefore(20, 2)),
      body(`Jumelle deux ${suffix}`, monthsBefore(40, 5)),
    ];
    const results = await Promise.all(inputs.map((input) => post(user, input)));
    expect(results.map((res) => res.status).sort()).toEqual([200, 409]);
    const loser = results.find((res) => res.status === 409);
    expect(loser?.json.error?.code).toBe('HOUSE_ALREADY_EXISTS');
    const winner = inputs[results.findIndex((res) => res.status === 200)];
    expect(await housesOf(user)).toHaveLength(1);
    expect(await declarationOf(user)).toEqual([winner?.birth]);
  });

  it('refuse une fondation sans déclaration de naissance', async () => {
    const user = await newAccount(owner);
    const res = await post(user, body(`Sans âge ${suffix}`));
    expect(res).toMatchObject({ status: 400, json: { error: { code: 'VALIDATION_FAILED' } } });
    expect(res.json.error?.fields).toEqual(['birth']);
    expect([await housesOf(user), await declarationOf(user)]).toEqual([[], []]);
  });
  /** Un compte sans maison qui a déjà déclaré sa naissance (`account.declareBirth`, #1319). */
  const declaredFirst = async (birth: Birth) => {
    const user = await newAccount(owner);
    await owner
      .insertInto('game.birth_declarations')
      .values({ user_id: user, birth_year: birth.year, birth_month: birth.month })
      .execute();
    return user;
  };

  it('garde la déclaration faite avant la fondation (#1319) : la fondation ne la remplace pas', async () => {
    const declared = monthsBefore(30, 4);
    // Plus âgée ou plus jeune, la naissance saisie à la fondation ne change pas la déclaration.
    for (const [index, birth] of [monthsBefore(60, 0), monthsBefore(minimum, 1)].entries()) {
      const user = await declaredFirst(declared);
      const res = await post(user, body(`Gardée ${'ab'[index]} ${suffix}`, birth));
      expect(res).toMatchObject({ status: 200, json: { ok: true } });
      expect(await housesOf(user)).toHaveLength(1);
      expect(await declarationOf(user)).toEqual([declared]);
    }
  });

  it('refuse un compte dont la déclaration, faite avant la fondation, n’a pas l’âge minimal', async () => {
    // Déclaré majeur, puis rajeuni sous quinze ans par le compte lui-même (`account.correctBirth`).
    const user = await declaredFirst(monthsBefore(30, 0));
    const corrected = await app.request('/api/commands/account.correctBirth', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'Idempotency-Key': randomUUID(),
        authorization: `Bearer ${user}`,
      },
      body: JSON.stringify({ birth: monthsBefore(minimum, 0) }),
    });
    expect(corrected.status).toBe(200);
    const res = await post(user, body(`Rajeunie ${suffix}`, monthsBefore(40, 0)));
    expect(res).toMatchObject({ status: 409, json: { error: { code: 'TOO_YOUNG' } } });
    expect(await housesOf(user)).toEqual([]);
    expect(await declarationOf(user)).toEqual([monthsBefore(minimum, 0)]);
  });
});
