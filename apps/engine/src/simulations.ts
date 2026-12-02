import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDb, type Db } from '@oikos/db';
import { sql } from 'kysely';

/*
 * Simulations d'Olympe (docs/specs/15-back-office-olympe.md 15.2, #761) : le moteur joue, une à la fois et en tâche de
 * fond, les simulations demandées par `admin.requestSimulation`. Il lance la commande locale du simulateur (#284),
 * dans son propre processus, sur la base de simulation (`SIMULATOR_DATABASE_URL`), jamais sur celle du jeu, puis garde
 * le rapport, ou l'erreur, dans `admin.simulations`.
 */

/** Commande locale du simulateur, lue dans les sources de l'API : le moteur ne dépend pas de l'API. */
export const SIMULATOR_SCRIPT = fileURLToPath(
  new URL('../../api/src/simulate.ts', import.meta.url),
);
/** Durée au-delà de laquelle une simulation est arrêtée et notée en échec (limite technique). */
export const SIMULATION_TIMEOUT_MS = 2 * 3_600_000;
/** Longueur d'une erreur gardée (la base n'en admet pas davantage) : son début, puis la fin de la sortie d'erreur. */
const MAX_ERROR = 4_000;
const STDERR_TAIL = MAX_ERROR - 100;
/**
 * Variables de l'environnement du moteur transmises au simulateur, et elles seules : ni la base du jeu, ni la base
 * de la candidate (`SIMULATE_CANDIDATE_DATABASE_URL`), ni un secret. `DATABASE_URL` y est la base de simulation.
 */
export const SIMULATOR_ENV = [
  'PATH',
  'HOME',
  'TMPDIR',
  'TZ',
  'LANG',
  'NODE_ENV',
  'BALANCE_SCENARIO',
];
/** Groupes de processus des simulateurs lancés, arrêtés avec le moteur (`stopSimulations`). */
const running = new Set<number>();
/** Arrête un groupe de processus ; un groupe déjà fini (`ESRCH`) n'est pas une erreur. */
function killGroup(pid: number) {
  try {
    process.kill(-pid, 'SIGKILL');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
  }
}
/** Arrête tout simulateur en cours, à l'arrêt du moteur : sa simulation sera notée interrompue au passage suivant. */
export function stopSimulations() {
  for (const pid of running) killGroup(pid);
}

export interface SimulationTaskRequest {
  /**
   * `SIMULATOR_DATABASE_URL`, connexion propriétaire de la base de simulation, qui ne doit pas être celle du moteur ;
   * absente, toute simulation échoue.
   */
  simulatorUrl: string | undefined;
  script?: string;
  timeoutMs?: number;
}

/**
 * Vrai si l'adresse ne donne pas explicitement l'hôte, le port, l'utilisateur et la base : node-postgres les compléterait
 * par `PGHOST`, `PGPORT`, `PGUSER` et `PGDATABASE`, que le moteur voit et que le simulateur ne reçoit pas (ADR 0016).
 */
export function incompleteAddress(url: string) {
  const parsed = URL.parse(url);
  if (!parsed || !['postgres:', 'postgresql:'].includes(parsed.protocol)) return true;
  return !parsed.hostname || !parsed.port || !parsed.username || parsed.pathname.length <= 1;
}

/**
 * Vrai si `simulatorUrl` désigne la base où `conn` est connecté, quel que soit le texte des deux adresses : un verrou
 * consultatif ne vaut que dans sa base, donc celui que `conn` tient ne se prend ailleurs que dans une autre base.
 */
export async function designatesSameDatabase(conn: Db, simulatorUrl: string) {
  const key = randomBytes(8).readBigInt64BE().toString();
  const other = createDb(simulatorUrl, { max: 1 });
  await sql`select pg_advisory_lock(${key}::bigint)`.execute(conn);
  try {
    const { rows } = await sql<{ free: boolean }>`
      select pg_try_advisory_lock(${key}::bigint) as free`.execute(other);
    if (rows[0]?.free) await sql`select pg_advisory_unlock(${key}::bigint)`.execute(other);
    return rows[0]?.free !== true;
  } finally {
    await sql`select pg_advisory_unlock(${key}::bigint)`.execute(conn);
    await other.destroy();
  }
}

/** Joue une simulation dans un processus à part ; rend le rapport JSON, ou lève avec la fin de sa sortie d'erreur. */
async function play(
  simulatorUrl: string,
  simulation: { candidate: unknown; days: number; seed: string },
  script: string,
  timeoutMs: number,
): Promise<unknown> {
  const dir = await mkdtemp(join(tmpdir(), 'oikos-simulation-'));
  try {
    const [candidate, output] = [join(dir, 'candidate.json'), join(dir, 'report.json')];
    await writeFile(candidate, JSON.stringify(simulation.candidate));
    // Les deux parties sur la base de simulation, et sur elle seule.
    const env: NodeJS.ProcessEnv = { DATABASE_URL: simulatorUrl };
    for (const name of SIMULATOR_ENV) if (process.env[name]) env[name] = process.env[name];
    // `--option=valeur` : une graine qui commence par `-` n'est pas prise pour une option.
    const args = [`--candidate=${candidate}`, `--days=${simulation.days}`];
    args.push(`--seed=${simulation.seed}`, `--json=${output}`);
    const child = spawn(process.execPath, ['--import', 'tsx', script, ...args], {
      cwd: dirname(script),
      env,
      stdio: ['ignore', 'ignore', 'pipe'],
      // Un groupe de processus à lui : l'arrêt atteint aussi ses deux parties.
      detached: true,
    });
    const pid = child.pid;
    if (pid) running.add(pid);
    let stderr = '';
    child.stderr.on('data', (chunk: Buffer) => {
      stderr = (stderr + chunk.toString()).slice(-STDERR_TAIL);
    });
    const timer = setTimeout(() => {
      stderr = `${stderr}\nStopped after ${timeoutMs / 60_000} minutes`.slice(-STDERR_TAIL);
      if (pid) killGroup(pid);
    }, timeoutMs);
    const code = await new Promise<number | null>((resolve, reject) => {
      child.on('error', reject);
      child.on('close', resolve);
    }).finally(() => {
      clearTimeout(timer);
      if (pid) running.delete(pid);
    });
    if (code !== 0) throw new Error(`Simulator exited with code ${code}:\n${stderr.trim()}`);
    return JSON.parse(await readFile(output, 'utf8')) as unknown;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/**
 * Joue la simulation en attente, s'il y en a une. Deux moteurs ne travaillent pas ensemble : verrou de session essayé
 * sans attendre, tenu toute la simulation ; une simulation restée en cours sans ce verrou a perdu son moteur et est
 * notée en échec. Rend la simulation jouée et son issue, ou `null`.
 */
export async function runNextSimulation(db: Db, request: SimulationTaskRequest) {
  const lock = sql`hashtextextended('admin.simulations', 0)`;
  return db.connection().execute(async (conn) => {
    const { rows } = await sql<{ locked: boolean }>`
      select pg_try_advisory_lock(${lock}) as locked`.execute(conn);
    if (rows[0]?.locked !== true) return null;
    try {
      await conn
        .updateTable('admin.simulations')
        .set({ state: 'failed', error: 'Interrupted: the engine stopped during the simulation.' })
        .where('state', '=', 'running')
        .execute();
      const simulation = await conn
        .updateTable('admin.simulations')
        .set({ state: 'running' })
        .where('state', '=', 'queued')
        .returning(['id', 'candidate', 'days', 'seed'])
        .executeTakeFirst();
      if (!simulation) return null;
      const finish = (
        set: { state: 'done'; report: string } | { state: 'failed'; error: string },
      ) => conn.updateTable('admin.simulations').set(set).where('id', '=', simulation.id).execute();
      try {
        const { simulatorUrl } = request;
        if (!simulatorUrl)
          throw new Error('SIMULATOR_DATABASE_URL is not set: no simulation database.');
        if (incompleteAddress(simulatorUrl))
          throw new Error(
            'SIMULATOR_DATABASE_URL must name its host, port, user and database: refused.',
          );
        if (await designatesSameDatabase(conn, simulatorUrl))
          throw new Error('SIMULATOR_DATABASE_URL designates the game database: refused.');
        const script = request.script ?? SIMULATOR_SCRIPT;
        const report = await play(
          simulatorUrl,
          simulation,
          script,
          request.timeoutMs ?? SIMULATION_TIMEOUT_MS,
        );
        await finish({ state: 'done', report: JSON.stringify(report) });
        return { id: simulation.id, state: 'done' as const };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        await finish({ state: 'failed', error: message.slice(0, MAX_ERROR) });
        return { id: simulation.id, state: 'failed' as const, error: message };
      }
    } finally {
      await sql`select pg_advisory_unlock(${lock})`.execute(conn);
    }
  });
}
