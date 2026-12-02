import { ensureInitialConfig, INITIAL_CONFIG, publishVersion, validateConfig } from '@oikos/config';
import { createDb, serviceRoleUrl } from '@oikos/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CandidateError, parseCandidate, readCandidate } from './candidate';
import { SETTLEMENTS, SLUGS } from './world';

const databaseUrl =
  process.env['DATABASE_URL'] ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const db = createDb(serviceRoleUrl(databaseUrl));
afterAll(() => db.destroy());

// Le fichier publie sa propre version (#1513) : aucune migration ni `seed.sql` n'en crée, et la version n° 1 de la base
// partagée est celle du premier fichier qui en a publié une, pas forcément la configuration initiale. La configuration
// initiale est d'abord publiée et activée si la base n'en a aucune : sur une base neuve, une première version jamais
// activée rendrait `ensureInitialConfig` sans effet pour les autres fichiers. Chaque passage ajoute une version.
let version: number;
beforeAll(async () => {
  await ensureInitialConfig(db, INITIAL_CONFIG);
  const published = await publishVersion(db, INITIAL_CONFIG, {
    note: 'candidate.integration.test',
  });
  if (!published.ok) throw new Error(published.errors.join('; '));
  version = published.version.number;
});

describe('readCandidate : version enregistrée', () => {
  it('lit une version de la base, que le schéma et le scénario acceptent', async () => {
    const text = await readCandidate({ version, databaseUrl });
    // La version enregistrée est la configuration validée (valeurs par défaut du schéma comprises).
    const validated = validateConfig(INITIAL_CONFIG);
    if (!validated.ok) throw new Error(validated.errors.join('; '));
    expect(JSON.parse(text)).toEqual(JSON.parse(JSON.stringify(validated.config)));
    const recipes = Object.values(SETTLEMENTS).flatMap((roles) => roles.flatMap((r) => r.sites));
    expect(() => parseCandidate(text, { slugs: SLUGS, recipes })).not.toThrow();
  });
  it('refuse un numéro inconnu, désigné', async () => {
    await expect(readCandidate({ version: 999_999, databaseUrl })).rejects.toThrow(CandidateError);
    await expect(readCandidate({ version: 999_999, databaseUrl })).rejects.toThrow(/#999999/);
  });
});
