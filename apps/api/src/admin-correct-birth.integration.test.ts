import { createHash, randomUUID } from 'node:crypto';
import type { AdminRole } from '@oikos/contracts';
import { createDb, serviceRoleUrl } from '@oikos/db';
import { sql } from 'kysely';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from './app';
import { unlimited } from './rate-limit';
import { canonicalJson } from './registry';
import { createTelemetry } from './telemetry';
import { newAccount, testConfig, testVerifier } from './test-config';

// Correction d'une déclaration de naissance par l'équipe (#750), contre Supabase local : vers un âge plus grand
// seulement, par le support ou un super-administrateur, jamais pour soi, tracée au journal d'audit sans la naissance.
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
// Les rôles de l'équipe inscrits ici sont retirés à la fin, comme dans les autres tests d'Olympe.
const staff: string[] = [];
afterAll(async () => {
  await sql`delete from admin.roles where user_id = any(${staff}::uuid[])`.execute(owner);
  await Promise.all([db.destroy(), owner.destroy()]);
});

type Birth = { year: number; month: number };
type Reply = { ok: boolean; data?: Record<string, unknown>; error?: { code: string } };
async function send(command: string, token: string, input: unknown, key: string = randomUUID()) {
  const res = await app.request(`/api/commands/${command}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'Idempotency-Key': key,
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(input),
  });
  return {
    status: res.status,
    replayed: res.headers.get('Idempotent-Replay'),
    json: (await res.json()) as Reply,
  };
}
const correct = (token: string, userId: string, birth: Birth, key?: string) =>
  send('admin.correctBirth', token, { userId, birth }, key);
async function declared(birth: Birth | null, user?: string) {
  const id = user ?? (await newAccount(owner));
  if (birth)
    await owner
      .insertInto('game.birth_declarations')
      .values({ user_id: id, birth_year: birth.year, birth_month: birth.month })
      .execute();
  return id;
}
let root: Promise<string> | undefined;
/** Un compte de l'équipe avec son rôle, accordé par un super-administrateur inscrit à la main. */
async function member(role: AdminRole) {
  const id = await newAccount(owner);
  root ??= (async () => {
    const first = await newAccount(owner);
    staff.push(first);
    await sql`insert into admin.roles (user_id, role) values (${first}, 'super_admin')`.execute(
      owner,
    );
    return first;
  })();
  staff.push(id);
  await sql`insert into admin.roles (user_id, role, granted_by) values (${id}, ${role}, ${await root})`.execute(
    owner,
  );
  return id;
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
    .where('command', '=', 'admin.correctBirth')
    .orderBy('id')
    .execute();

describe('admin.correctBirth (#750)', () => {
  it('le support vieillit une déclaration ; l’audit nomme le compte, jamais la naissance', async () => {
    const [support, alice] = [await member('support'), await declared({ year: 2012, month: 5 })];
    const res = await correct(`aal2:${support}`, alice, { year: 2007, month: 5 });
    expect(res).toMatchObject({ status: 200, json: { ok: true, data: { userId: alice } } });
    expect(await stateOf(alice)).toMatchObject({ year: 2007, month: 5, corrected_by: support });
    const [log] = await logOf(support);
    expect(log?.input).toEqual({ userId: alice });
    const events = await owner
      .selectFrom('game.domain_events')
      .select(['type', 'payload'])
      .where('command_id', '=', log?.id ?? '')
      .execute();
    expect(events).toEqual([{ type: 'BirthCorrected', payload: { userId: alice, by: 'team' } }]);
    const audit = await app.request('/api/admin/audit?limit=100', {
      headers: { authorization: `Bearer aal2:${await root}` },
    });
    const { data } = (await audit.json()) as { data: { entries: Record<string, unknown>[] } };
    const entry = data.entries.find((row) => row['id'] === log?.id);
    expect(entry).toMatchObject({ userId: support, command: 'admin.correctBirth', status: 'ok' });
    expect(Object.keys(entry?.['result'] as object).sort()).toEqual(['correctedAt', 'userId']);
  });

  it('un super-administrateur le peut aussi ; une naissance égale ou plus tardive est refusée', async () => {
    const [admin, bob] = [await member('super_admin'), await declared({ year: 2000, month: 6 })];
    for (const birth of [
      { year: 2000, month: 6 },
      { year: 2000, month: 7 },
      { year: 2010, month: 1 },
    ]) {
      const res = await correct(`aal2:${admin}`, bob, birth);
      expect(res.json.error?.code).toBe('BIRTH_NOT_OLDER');
    }
    expect(await stateOf(bob)).toMatchObject({ year: 2000, month: 6, corrected_at: null });
    expect((await correct(`aal2:${admin}`, bob, { year: 2000, month: 5 })).status).toBe(200);
    // Chaque essai refusé reste lisible à l'audit, avec son compte visé : un sondage de la naissance se voit.
    const audit = await app.request('/api/admin/audit?limit=100', {
      headers: { authorization: `Bearer aal2:${await root}` },
    });
    const { data } = (await audit.json()) as { data: { entries: Record<string, unknown>[] } };
    const tries = data.entries.filter((row) => row['userId'] === admin);
    expect(tries.map((row) => [row['errorCode'], row['result']])).toEqual([
      [null, expect.objectContaining({ userId: bob })],
      ...Array(3).fill(['BIRTH_NOT_OLDER', { userId: bob }]),
    ]);
  });

  it('jamais pour son propre compte, ni pour un compte sans déclaration', async () => {
    const support = await declared({ year: 2000, month: 1 }, await member('support'));
    const self = await correct(`aal2:${support}`, support, { year: 1980, month: 1 });
    expect(self.json.error?.code).toBe('SELF_CORRECTION');
    expect(await stateOf(support)).toMatchObject({ year: 2000, month: 1, corrected_at: null });
    const legacy = await newAccount(owner);
    const none = await correct(`aal2:${support}`, legacy, { year: 1980, month: 1 });
    expect(none.json.error?.code).toBe('BIRTH_NOT_DECLARED');
    expect(await stateOf(legacy)).toBeUndefined();
  });

  it('refusée à un modérateur, à une session sans second facteur et à un joueur ; le refus ne garde pas la naissance', async () => {
    const [moderator, support] = [await member('moderator'), await member('support')];
    const player = await newAccount(owner);
    const carol = await declared({ year: 2011, month: 2 });
    for (const token of [`aal2:${moderator}`, support, `aal2:${player}`]) {
      const res = await correct(token, carol, { year: 1990, month: 2 });
      expect(res).toMatchObject({ status: 403, json: { error: { code: 'FORBIDDEN' } } });
    }
    expect(await stateOf(carol)).toMatchObject({ year: 2011, month: 2, corrected_at: null });
    const canonical = canonicalJson({ userId: carol });
    const [refused] = await logOf(moderator);
    expect(refused?.input).toEqual({
      redacted: true,
      bytes: Buffer.byteLength(canonical),
      sha256: createHash('sha256').update(canonical).digest('hex'),
    });
  });

  it('rejoue une clé sans corriger une seconde fois', async () => {
    const [support, dora] = [await member('support'), await declared({ year: 2010, month: 3 })];
    const key = randomUUID();
    const first = await correct(`aal2:${support}`, dora, { year: 2005, month: 3 }, key);
    const at = (await stateOf(dora))?.corrected_at;
    const again = await correct(`aal2:${support}`, dora, { year: 2005, month: 3 }, key);
    expect(again).toMatchObject({ status: 200, replayed: 'true', json: first.json });
    expect((await stateOf(dora))?.corrected_at).toEqual(at);
  });

  it('avec une correction du compte au même instant, les deux s’ordonnent sur la ligne', async () => {
    const [support, eve] = [await member('support'), await declared({ year: 1990, month: 1 })];
    const [team, own] = await Promise.all([
      correct(`aal2:${support}`, eve, { year: 1980, month: 1 }),
      send('account.correctBirth', eve, { birth: { year: 1995, month: 1 } }),
    ]);
    expect([team.status, own.status]).toEqual([200, 200]);
    // L'équipe en dernier : 1980, avec son auteur ; le compte en dernier : 1995, sans auteur d'équipe.
    const state = await stateOf(eve);
    expect([
      { year: 1980, corrected_by: support },
      { year: 1995, corrected_by: null },
    ]).toContainEqual({ year: state?.year, corrected_by: state?.corrected_by });
  });
});
