// Contrôle des budgets de performance du client (`PERFORMANCE_BUDGET`, `packages/config/src/client.ts`), lancé par
// `ci` après `vite build` : lit le manifeste de construction et les fichiers de `dist/`, sans navigateur.
// Usage : node apps/web/scripts/check-budgets.mjs [dossier dist]
import { build } from 'esbuild';
import { Buffer } from 'node:buffer';
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const web = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dist = resolve(process.argv[2] ?? join(web, 'dist'));

// Le calcul est en TypeScript (testé par Vitest) : on l'empaquette avec le budget, sans fichier écrit.
const entry = `
export { PERFORMANCE_BUDGET } from '@oikos/config/client';
export { measureRoutes, violations } from './src/perf-budget.ts';`;
const { outputFiles } = await build({
  stdin: { contents: entry, resolveDir: web, loader: 'ts' },
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'node',
});
const code = outputFiles[0].text;
const lib = await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);

const manifest = JSON.parse(readFileSync(join(dist, '.vite', 'manifest.json'), 'utf8'));
const gzipSize = (file) => gzipSync(readFileSync(join(dist, file)), { level: 9 }).length;
const measures = lib.measureRoutes(lib.PERFORMANCE_BUDGET, manifest, gzipSize);

for (const m of measures) {
  const max = lib.PERFORMANCE_BUDGET.routes[m.route].maxGzipKb;
  console.log(
    `${m.route.padEnd(24)} ${(m.gzipBytes / 1000).toFixed(1).padStart(6)} ko / ${max} ko   ${String(m.firstDisplayMs).padStart(5)} ms / ${lib.PERFORMANCE_BUDGET.firstDisplayMs} ms${m.lazy ? '  (écran à la demande)' : ''}`,
  );
}
const failures = lib.violations(lib.PERFORMANCE_BUDGET, measures);
if (failures.length > 0) {
  console.error(`\nBudgets dépassés :\n- ${failures.join('\n- ')}`);
  process.exit(1);
}
console.log('\nBudgets de performance tenus.');
