import { writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';

/*
 * Simulateur factice des tests du moteur (#761), lancé à la place de `apps/api/src/simulate.ts` par `runNextSimulation`
 * (option `script`). Il lit ses arguments comme la commande réelle, puis écrit dans son rapport ce qu'il a reçu : ses
 * arguments, sa base (`DATABASE_URL`) et les noms des variables de son environnement. Une graine qui commence par
 * `attente` le fait attendre qu'on l'arrête.
 */
const { values } = parseArgs({
  options: {
    candidate: { type: 'string' },
    days: { type: 'string' },
    seed: { type: 'string' },
    json: { type: 'string' },
  },
});
if (values.seed?.startsWith('attente')) setInterval(() => undefined, 1_000);
else if (values.json)
  await writeFile(
    values.json,
    JSON.stringify({
      args: values,
      databaseUrl: process.env['DATABASE_URL'] ?? null,
      env: Object.keys(process.env).sort(),
    }),
  );
else throw new Error('--json is missing');
