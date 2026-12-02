import { randomUUID } from 'node:crypto';
import { ensureInitialConfig, INITIAL_CONFIG, type GameConfig } from '@oikos/config';
import { type AdminRole } from '@oikos/contracts';
import { sql } from 'kysely';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { WORLD_SEED } from './balance/world';
import { codeOf, db, owner, type Reply } from './chat-test-world';
import { createApp } from './app';
import { DEFAULT_SIMULATION_SEED } from './commands/admin-simulation';
import { unlimited } from './rate-limit';
import { createTelemetry } from './telemetry';
import { newAccount, testConfig, testVerifier } from './test-config';

// Simulateur d'Olympe (#761), côté API, contre Supabase local : demande, rôles, trace, refus avant toute simulation,
// une seule à la fois, lectures. Le moteur, qui joue la demande, a ses propres tests (`simulations.integration.test.ts`).
const app = createApp({
  db,
  telemetry: createTelemetry(db),
  verifyToken: testVerifier,
  rateLimiter: unlimited,
  loadConfig: testConfig,
});
const BASE = INITIAL_CONFIG as GameConfig;
const staff: string[] = [];
afterAll(async () => {
  await sql`delete from admin.roles where user_id = any(${staff}::uuid[])`.execute(owner);
  await Promise.all([db.destroy(), owner.destroy()]);
});
/** La même commande, par la route de toutes les commandes : le registre seul y contrôle le rôle. */
const command = (user: string, body: unknown) =>
  request(user, body, randomUUID(), '/api/commands/admin.requestSimulation');
/** Toute simulation active (d'un autre test) est notée en échec : la place est libre. */
async function release() {
  await sql`update admin.simulations set state = 'running' where state = 'queued'`.execute(owner);
  await sql`update admin.simulations set state = 'failed', error = 'test' where state = 'running'`.execute(
    owner,
  );
}
beforeAll(() => ensureInitialConfig(db, INITIAL_CONFIG));
beforeEach(release);
let root: string | undefined;
async function member(role: AdminRole) {
  const id = randomUUID();
  await sql`insert into auth.users (id, email) values (${id}, ${`${id}@example.test`})`.execute(
    owner,
  );
  staff.push(id);
  root ??= role === 'super_admin' ? id : await member('super_admin');
  const grantedBy = root === id ? null : root;
  await sql`insert into admin.roles (user_id, role, granted_by) values (${id}, ${role}, ${grantedBy})`.execute(
    owner,
  );
  return id;
}
const call = async (user: string, path: string, init: RequestInit = {}): Promise<Reply> => {
  const res = await app.request(path, {
    ...init,
    headers: {
      authorization: `Bearer ${user}`,
      'content-type': 'application/json',
      ...init.headers,
    },
  });
  return {
    status: res.status,
    replayed: res.headers.get('Idempotent-Replay'),
    body: (await res.json()) as Reply['body'],
  };
};
const request = (
  user: string,
  body: unknown,
  key: string = randomUUID(),
  path = '/api/admin/simulations',
) =>
  call(user, path, {
    method: 'POST',
    headers: { 'Idempotency-Key': key },
    body: JSON.stringify(body),
  });
const candidate = (patch: Record<string, unknown> = {}) => ({
  candidate: { config: { ...BASE, ...patch } },
  days: 2,
});
const active = async () =>
  (
    await sql<{
      n: number;
    }>`select count(*)::int as n from admin.simulations where state in ('queued', 'running')`.execute(
      owner,
    )
  ).rows[0]?.n;

describe('demande de simulation', () => {
  it('ouverte au super-administrateur et au concepteur de jeu, à second facteur ; tracée et rejouable', async () => {
    const designer = await member('game_designer');
    const key = randomUUID();
    const first = await request(`aal2:${designer}`, candidate(), key);
    expect(first.status).toBe(200);
    expect(first.body.data.unsimulated).toEqual([]);
    const again = await request(`aal2:${designer}`, candidate(), key);
    expect([again.replayed, again.body]).toEqual(['true', first.body]);
    const logged = await db
      .selectFrom('game.command_log')
      .select(['command', 'status', 'admin_role'])
      .where('user_id', '=', designer)
      .where('idempotency_key', '=', key)
      .execute();
    expect(logged).toEqual([
      { command: 'admin.requestSimulation', status: 'ok', admin_role: 'game_designer' },
    ]);
    const row = await db
      .selectFrom('admin.simulations')
      .select(['state', 'requested_by', 'days', 'seed', 'version_id'])
      .where('id', '=', first.body.data.simulationId)
      .executeTakeFirst();
    expect(row).toEqual({
      state: 'queued',
      requested_by: designer,
      days: 2,
      seed: WORLD_SEED,
      version_id: null,
    });
    expect(DEFAULT_SIMULATION_SEED).toBe(WORLD_SEED);
    await release();
    const admin = await member('super_admin');
    expect((await request(`aal2:${admin}`, candidate())).status).toBe(200);
  });

  it('refusée aux autres rôles, sans second facteur, et sans clé d’idempotence', async () => {
    for (const role of ['observer', 'community_manager', 'moderator', 'support'] as const) {
      const user = `aal2:${await member(role)}`;
      expect(codeOf(await request(user, candidate()))).toEqual([403, 'FORBIDDEN']);
      expect(codeOf(await command(user, candidate()))).toEqual([403, 'FORBIDDEN']);
      expect(codeOf(await call(user, '/api/admin/simulations'))).toEqual([403, 'FORBIDDEN']);
      expect(codeOf(await call(user, `/api/admin/simulations/${randomUUID()}`))).toEqual([
        403,
        'FORBIDDEN',
      ]);
    }
    const designer = await member('game_designer');
    expect(codeOf(await request(designer, candidate()))).toEqual([403, 'FORBIDDEN']);
    expect(codeOf(await command(designer, candidate()))).toEqual([403, 'FORBIDDEN']);
    const player = `aal2:${await newAccount(owner)}`;
    expect(codeOf(await request(player, candidate()))).toEqual([403, 'FORBIDDEN']);
    const noKey = await call(`aal2:${designer}`, '/api/admin/simulations', {
      method: 'POST',
      body: JSON.stringify(candidate()),
    });
    expect(codeOf(noKey)).toEqual([400, 'IDEMPOTENCY_KEY_REQUIRED']);
    expect(await active()).toBe(0);
  });

  it('une candidate que le schéma refuse l’est avant toute simulation, champ désigné', async () => {
    const designer = `aal2:${await member('game_designer')}`;
    const refused = await request(designer, candidate({ starting: { grantOboles: -1 } }));
    expect(codeOf(refused)).toEqual([409, 'CANDIDATE_INVALID']);
    expect(refused.body.error).toMatchObject({
      fields: expect.arrayContaining([expect.stringMatching(/^starting\.grantOboles: /)]),
    });
    const clock = { ...BASE.clock, tickMinutes: 7 };
    expect(codeOf(await request(designer, candidate({ clock })))).toEqual([
      409,
      'CANDIDATE_INVALID',
    ]);
    const tooLong = await request(designer, { ...candidate(), days: 31 });
    expect([...codeOf(tooLong), tooLong.body.error]).toMatchObject([
      400,
      'VALIDATION_FAILED',
      { fields: ['days'] },
    ]);
    const unknown = { candidate: { versionId: randomUUID() } };
    expect(codeOf(await request(designer, unknown))).toEqual([404, 'CONFIG_VERSION_NOT_FOUND']);
    expect(await active()).toBe(0);
  });

  it('une version enregistrée, et les champs que le banc ne simule pas, dits avant de jouer', async () => {
    const designer = `aal2:${await member('game_designer')}`;
    const version = await db.selectFrom('config.versions').select('id').executeTakeFirstOrThrow();
    const reply = await request(designer, { candidate: { versionId: version.id } });
    expect(reply.status).toBe(200);
    const row = await db
      .selectFrom('admin.simulations')
      .select(['version_id', 'days'])
      .where('id', '=', reply.body.data.simulationId)
      .executeTakeFirst();
    expect(row).toEqual({ version_id: version.id, days: 30 });
    await release();
    const starting = { ...BASE.starting, grantOboles: 1 };
    const changed = await request(designer, candidate({ starting }));
    expect(changed.body.data.unsimulated).toEqual(['starting.grantOboles']);
  });

  it('une seule à la fois, même demandées ensemble', async () => {
    const designer = `aal2:${await member('game_designer')}`;
    const replies = await Promise.all([1, 2, 3].map(() => request(designer, candidate())));
    expect(replies.map(codeOf).sort()).toEqual([
      [200, undefined],
      [409, 'SIMULATION_BUSY'],
      [409, 'SIMULATION_BUSY'],
    ]);
    expect(await active()).toBe(1);
  });
});

describe('lectures du simulateur', () => {
  it('la liste, les plus récentes d’abord, puis une simulation et son rapport', async () => {
    const designer = `aal2:${await member('game_designer')}`;
    const { simulationId } = (
      await request(designer, { ...candidate(), seed: 'graine-de-lecture-761' })
    ).body.data;
    const list = await call(designer, '/api/admin/simulations');
    expect(list.body.data.simulations[0]).toMatchObject({
      id: simulationId,
      state: 'queued',
      seed: 'graine-de-lecture-761',
      startedAt: null,
      error: null,
    });
    expect(list.body.data.simulations[0]).not.toHaveProperty('report');
    await sql`update admin.simulations set state = 'running' where id = ${simulationId}`.execute(
      owner,
    );
    await sql`update admin.simulations set state = 'done', report = '{"deltas": {"supply/world": 0}}' where id = ${simulationId}`.execute(
      owner,
    );
    const read = await call(designer, `/api/admin/simulations/${simulationId}`);
    expect(read.body.data).toMatchObject({
      state: 'done',
      report: { deltas: { 'supply/world': 0 } },
    });
    expect(codeOf(await call(designer, `/api/admin/simulations/${randomUUID()}`))).toEqual([
      404,
      'SIMULATION_NOT_FOUND',
    ]);
    expect(codeOf(await call(designer, '/api/admin/simulations/pas-un-id'))).toEqual([
      400,
      'VALIDATION_FAILED',
    ]);
  });
});
