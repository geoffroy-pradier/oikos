import {
  adminSimulationReportSchema,
  adminSimulationsSchema,
  type AdminSimulation,
  type AdminSimulationReport,
} from '@oikos/contracts';
import type { Db, GameDatabase } from '@oikos/db';
import type { Selectable } from 'kysely';

/** Demandes rendues par la liste du simulateur (limite technique) : les plus récentes. */
const MAX_SIMULATIONS = 50;

const COLUMNS = [
  'id',
  'state',
  'requested_by',
  'version_id',
  'days',
  'seed',
  'created_at',
  'started_at',
  'finished_at',
  'error',
] as const;
type Row = Pick<Selectable<GameDatabase['admin.simulations']>, (typeof COLUMNS)[number]>;

const summary = (row: Row): Record<keyof AdminSimulation, unknown> => ({
  id: row.id,
  state: row.state,
  requestedBy: row.requested_by,
  versionId: row.version_id,
  days: row.days,
  seed: row.seed,
  createdAt: row.created_at.toISOString(),
  startedAt: row.started_at?.toISOString() ?? null,
  finishedAt: row.finished_at?.toISOString() ?? null,
  error: row.error,
});

/** Simulations d'Olympe (#761), les plus récentes d'abord, sans la candidate ni le rapport. */
export async function readSimulations(db: Db) {
  const rows = await db
    .selectFrom('admin.simulations')
    .select(COLUMNS)
    .orderBy('created_at', 'desc')
    .orderBy('id', 'desc')
    .limit(MAX_SIMULATIONS)
    .execute();
  return adminSimulationsSchema.parse({ simulations: rows.map(summary) });
}

/** Une simulation et son rapport (nul tant qu'elle n'est pas finie), ou `null` si elle n'existe pas. */
export async function readSimulation(db: Db, id: string): Promise<AdminSimulationReport | null> {
  const row = await db
    .selectFrom('admin.simulations')
    .select([...COLUMNS, 'report'])
    .where('id', '=', id)
    .executeTakeFirst();
  return row ? adminSimulationReportSchema.parse({ ...summary(row), report: row.report }) : null;
}
