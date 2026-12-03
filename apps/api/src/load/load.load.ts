import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { createDb, serviceRoleUrl } from '@oikos/db';
import { afterAll, expect, it } from 'vitest';
import { createApp } from '../app';
import { unlimited } from '../rate-limit';
import { createTelemetry } from '../telemetry';
import { testConfig, testVerifier } from '../test-config';
import { runLoad } from './run';
import { LOAD_THRESHOLDS, profileFromEnv } from './thresholds';

/*
 * Banc de charge de l'API de jeu (#1481, docs/specs/14-infrastructure.md 14.1) : des joueurs simulés enchaînent les
 * commandes de l'agora, de la maison et de la cité contre Supabase local, tous en même temps, par l'application
 * Hono sans réseau. La limite de débit est ôtée (`unlimited`) : le banc mesure les commandes, pas le limiteur.
 * Il échoue au-dessus des seuils de `thresholds.ts` et si le grand livre n'est pas équilibré après la charge.
 * Lancé à la main (`pnpm test:load`, ou le workflow `load`), jamais par `ci`. `LOAD_REPORT` donne le fichier du rapport.
 */
// Pas de base par défaut : le banc crée un monde, des comptes et des maisons qu'il ne nettoie pas, et ne doit pas les
// laisser dans la base de développement partagée par mégarde. La CI donne `DATABASE_URL`.
const DATABASE_URL = process.env['DATABASE_URL'];
if (!DATABASE_URL)
  throw new Error('DATABASE_URL est requis : donnez la base, de préférence dédiée, du banc.');
const db = createDb(serviceRoleUrl(DATABASE_URL), { max: 20 });
const owner = createDb(DATABASE_URL);
const app = createApp({
  db,
  telemetry: createTelemetry(db),
  verifyToken: testVerifier,
  rateLimiter: unlimited,
  loadConfig: testConfig,
});
afterAll(() => Promise.all([db.destroy(), owner.destroy()]));

it('tient les seuils et laisse le grand livre équilibré', { timeout: 30 * 60_000 }, async () => {
  const report = await runLoad(
    { app, db, owner },
    { profile: profileFromEnv(process.env), thresholds: LOAD_THRESHOLDS, seed: 'load' },
  );
  const file = process.env['LOAD_REPORT'];
  if (file) {
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, JSON.stringify(report, null, 2));
  }
  console.info(JSON.stringify({ ...report, byCommand: undefined }));
  expect(report.breaches).toEqual([]);
});
