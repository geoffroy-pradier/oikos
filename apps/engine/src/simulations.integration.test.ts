import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { INITIAL_CONFIG } from '@oikos/config';
import { createDb, serviceRoleUrl } from '@oikos/db';
import { sql } from 'kysely';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  designatesSameDatabase,
  incompleteAddress,
  runNextSimulation,
  SIMULATOR_ENV,
  stopSimulations,
} from './simulations';

// Simulations d'Olympe (#761), côté moteur, contre Supabase local. La base vide `empty`, créée ici, sert de base de
// simulation distincte sans schéma : la simulation y échoue. La simulation menée à son terme demande une base de
// simulation migrée, désignée par `SIMULATOR_DATABASE_URL` ; sans elle, ce seul test est sauté.
const DATABASE_URL =
  process.env['DATABASE_URL'] ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const SIMULATOR_DATABASE_URL = process.env['SIMULATOR_DATABASE_URL'];
/** Simulateur factice : il rend ce qu'il a reçu, ou attend qu'on l'arrête. */
const FAKE = fileURLToPath(new URL('./simulator.integration-fixtures.ts', import.meta.url));
const db = createDb(serviceRoleUrl(DATABASE_URL));
const owner = createDb(DATABASE_URL);
const EMPTY = `oikos_simulation_test_${randomUUID().slice(0, 8)}`;
const at = (url: string, database: string) => {
  const parsed = new URL(url);
  parsed.pathname = `/${database}`;
  return parsed.toString();
};
/** La base du jeu, autrement écrite : un autre hôte pour la même machine, et un paramètre de plus. */
const gameUrlRespelled = () => {
  const url = new URL(DATABASE_URL);
  url.hostname = url.hostname === 'localhost' ? '127.0.0.1' : 'localhost';
  url.searchParams.set('application_name', 'simulator');
  return url.toString();
};

beforeAll(() => sql`create database ${sql.id(EMPTY)} template template0`.execute(owner));
afterAll(async () => {
  await sql`drop database if exists ${sql.id(EMPTY)} with (force)`.execute(owner);
  await Promise.all([db.destroy(), owner.destroy()]);
});
/** Toute simulation active (d'un autre test) est notée en échec : la place est libre. */
beforeEach(async () => {
  await sql`update admin.simulations set state = 'running' where state = 'queued'`.execute(owner);
  await sql`update admin.simulations set state = 'failed', error = 'test' where state = 'running'`.execute(
    owner,
  );
});
const queue = async (days = 2, seed = 'graine-du-moteur-761') =>
  (
    await sql<{ id: string }>`insert into admin.simulations (requested_by, candidate, days, seed)
      values (${randomUUID()}, ${JSON.stringify(INITIAL_CONFIG)}, ${days}, ${seed}) returning id`.execute(
      owner,
    )
  ).rows[0]?.id;
const simulation = (id: string | undefined) =>
  db
    .selectFrom('admin.simulations')
    .select(['state', 'error', 'report', 'started_at', 'finished_at'])
    .where('id', '=', id ?? '')
    .executeTakeFirstOrThrow();
const worlds = async () =>
  (await sql<{ n: number }>`select count(*)::int as n from game.worlds`.execute(owner)).rows[0]?.n;

describe('base de simulation', () => {
  it('la base réellement désignée est comparée, pas le texte de l’adresse', async () => {
    const same = await db
      .connection()
      .execute((conn) => designatesSameDatabase(conn, gameUrlRespelled()));
    const other = await db
      .connection()
      .execute((conn) => designatesSameDatabase(conn, at(DATABASE_URL, EMPTY)));
    expect([same, other]).toEqual([true, false]);
  });

  it('refuse de tourner sur la base du jeu, et note l’échec sans rien y jouer', async () => {
    const [id, before] = [await queue(), await worlds()];
    const run = await runNextSimulation(db, { simulatorUrl: gameUrlRespelled() });
    expect(run).toMatchObject({ id, state: 'failed' });
    expect(await simulation(id)).toMatchObject({
      state: 'failed',
      error: 'SIMULATOR_DATABASE_URL designates the game database: refused.',
      report: null,
    });
    expect(await worlds()).toBe(before);
  });

  it('une adresse sans hôte, port, utilisateur ou base explicites est refusée, simulateur jamais lancé', async () => {
    const [id, full, noDatabase] = [await queue(), at(DATABASE_URL, EMPTY), at(DATABASE_URL, '')];
    // node-postgres prendrait `PGDATABASE` dans le moteur, que le simulateur ne reçoit pas : il jouerait ailleurs.
    process.env['PGDATABASE'] = EMPTY;
    try {
      await runNextSimulation(db, { simulatorUrl: noDatabase, script: FAKE });
    } finally {
      delete process.env['PGDATABASE'];
    }
    expect(await simulation(id)).toMatchObject({
      state: 'failed',
      error: 'SIMULATOR_DATABASE_URL must name its host, port, user and database: refused.',
      report: null,
    });
    const without = (field: 'port' | 'username') => {
      const url = new URL(full);
      url[field] = '';
      return url.toString();
    };
    const urls = [full, without('port'), without('username'), 'postgresql:///base', noDatabase];
    expect(urls.map(incompleteAddress)).toEqual([false, true, true, true, true]);
  });

  it('sans base de simulation, l’échec est noté', async () => {
    const id = await queue();
    await runNextSimulation(db, { simulatorUrl: undefined });
    expect(await simulation(id)).toMatchObject({
      state: 'failed',
      error: 'SIMULATOR_DATABASE_URL is not set: no simulation database.',
    });
  });
});

describe('tâche de fond', () => {
  it('une seule à la fois ; une simulation en échec est notée, avec la fin de sa sortie d’erreur', async () => {
    const id = await queue();
    const first = runNextSimulation(db, { simulatorUrl: at(DATABASE_URL, EMPTY) });
    await expect.poll(async () => (await simulation(id)).state).toBe('running');
    expect(await runNextSimulation(db, { simulatorUrl: at(DATABASE_URL, EMPTY) })).toBeNull();
    expect(await first).toMatchObject({ id, state: 'failed' });
    const failed = await simulation(id);
    expect(failed.error).toMatch(/^Simulator exited with code 1:\n/);
    expect(failed.error?.length).toBeLessThanOrEqual(4_000);
    expect(failed.finished_at?.getTime()).toBeGreaterThanOrEqual(failed.started_at?.getTime() ?? 0);
  }, 60_000);

  it('une simulation restée en cours sans moteur est notée interrompue', async () => {
    const id = await queue();
    await sql`update admin.simulations set state = 'running' where id = ${id}`.execute(owner);
    expect(await runNextSimulation(db, { simulatorUrl: undefined })).toBeNull();
    expect(await simulation(id)).toMatchObject({
      state: 'failed',
      error: 'Interrupted: the engine stopped during the simulation.',
    });
  });

  it('le simulateur ne reçoit que la base de simulation et ses arguments ; son rapport est gardé', async () => {
    const seed = '-graine-qui-commence-par-un-tiret';
    const [id, simulatorUrl] = [await queue(2, seed), at(DATABASE_URL, EMPTY)];
    // Ce que le moteur ne doit pas transmettre : la base de la candidate du banc, et toute autre variable.
    process.env['SIMULATE_CANDIDATE_DATABASE_URL'] = DATABASE_URL;
    process.env['OIKOS_TEST_UNLISTED'] = 'secret';
    try {
      expect(await runNextSimulation(db, { simulatorUrl, script: FAKE })).toEqual({
        id,
        state: 'done',
      });
    } finally {
      delete process.env['SIMULATE_CANDIDATE_DATABASE_URL'];
      delete process.env['OIKOS_TEST_UNLISTED'];
    }
    const done = await simulation(id);
    expect([done.state, done.error, done.finished_at === null]).toEqual(['done', null, false]);
    const report = done.report as {
      args: Record<string, string>;
      databaseUrl: string;
      env: string[];
    };
    expect(report.databaseUrl).toBe(simulatorUrl);
    expect(report.env).not.toContain('SIMULATE_CANDIDATE_DATABASE_URL');
    expect(
      report.env.filter((name) => name !== 'DATABASE_URL' && !SIMULATOR_ENV.includes(name)),
    ).toEqual([]);
    expect(report.args).toMatchObject({ days: '2', seed });
    expect(report.args['candidate']).toMatch(/candidate\.json$/);
  }, 60_000);

  it('à l’arrêt du moteur, le simulateur est arrêté avec son groupe, et l’échec noté', async () => {
    const id = await queue(2, 'attente-de-l-arret-du-moteur');
    let settled = false;
    const run = runNextSimulation(db, {
      simulatorUrl: at(DATABASE_URL, EMPTY),
      script: FAKE,
    }).finally(() => (settled = true));
    // Le simulateur est arrêté dès qu'il est lancé ; avant, l'arrêt ne fait rien.
    await expect
      .poll(() => (stopSimulations(), settled), { timeout: 30_000, interval: 100 })
      .toBe(true);
    expect(await run).toMatchObject({ id, state: 'failed' });
    expect((await simulation(id)).error).toMatch(/^Simulator exited with code null/);
  }, 60_000);

  it.skipIf(!SIMULATOR_DATABASE_URL)(
    'menée à son terme sur la base de simulation, rapport gardé, rien joué dans la base du jeu',
    async () => {
      const [id, before] = [await queue(2), await worlds()];
      const run = await runNextSimulation(db, { simulatorUrl: SIMULATOR_DATABASE_URL });
      expect(run).toEqual({ id, state: 'done' });
      const done = await simulation(id);
      expect(done).toMatchObject({ state: 'done', error: null });
      const report = done.report as { seed: string; days: number; deltas: Record<string, unknown> };
      expect([report.seed, report.days]).toEqual(['graine-du-moteur-761', 2]);
      expect(Object.keys(report.deltas).length).toBeGreaterThan(50);
      expect(await worlds()).toBe(before);
    },
    20 * 60_000,
  );
});
