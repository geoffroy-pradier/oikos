import type { Db } from '@oikos/db';
import { sql } from 'kysely';

/**
 * Transaction tenue ouverte par un test, pour qu'une commande en attende un verrou à un point connu (#1110) : `pid`
 * est sa connexion, `release` la valide (ou l'annule) et rend la connexion.
 */
export async function heldOpen(db: Db) {
  const trx = await db.startTransaction().execute();
  const { pid } = (await sql<{ pid: number }>`select pg_backend_pid() as pid`.execute(trx))
    .rows[0] ?? {
    pid: 0,
  };
  return {
    trx,
    pid,
    release: (commit = true) => (commit ? trx.commit() : trx.rollback()).execute(),
  };
}

/** Connexions qui attendent un verrou tenu par la connexion `pid`. */
export const blockedBy = async (db: Db, pid: number) =>
  (
    await sql<{ pid: number }>`
      select pid from pg_stat_activity where ${pid}::int = any(pg_blocking_pids(pid))`.execute(db)
  ).rows.map((row) => row.pid);

/** Attend que `check` réponde vrai, au plus `ms` millisecondes ; rend sa dernière réponse. */
export async function waitUntil(check: () => Promise<boolean>, ms = 5_000): Promise<boolean> {
  for (const end = Date.now() + ms; Date.now() < end;) {
    if (await check()) return true;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return check();
}

/** Une promesse et son état, lu sans l'attendre : réglée ou non. */
export function tracked<T>(promise: Promise<T>) {
  const state = { settled: false, promise };
  promise.then(
    () => (state.settled = true),
    () => (state.settled = true),
  );
  return state;
}
