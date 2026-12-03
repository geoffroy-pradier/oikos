import { defineConfig } from 'vitest/config';

const integration = process.env['VITEST_INTEGRATION'] === '1';
// Banc d'équilibrage des quatre cités (#281) : ses fichiers `.bench.ts` ne sont des tests ni des tests d'intégration.
const balance = process.env['VITEST_BALANCE'] === '1';
// Banc de charge (#1481) : ses fichiers `.load.ts` ne tournent que par `pnpm test:load`, à la main.
const load = process.env['VITEST_LOAD'] === '1';

export default defineConfig({
  test: {
    // Les tests d'intégration exigent Supabase local : ils ont leur propre commande (`pnpm test:integration`).
    include: load
      ? ['src/**/*.load.ts']
      : balance
        ? ['src/**/*.bench.ts']
        : integration
          ? ['src/**/*.integration.test.ts']
          : ['src/**/*.test.ts'],
    exclude: integration || balance || load ? [] : ['src/**/*.integration.test.ts'],
    // Un conflit entre transactions, rejoué par le registre, fait échouer un test qui ne l'accepte pas (#333).
    setupFiles: integration || balance || load ? ['src/conflicts.integration-fixtures.ts'] : [],
    // Certains tests d'intégration posent une contrainte temporaire pour simuler une panne : les fichiers
    // partagent la même base et s'exécutent donc l'un après l'autre.
    fileParallelism: !(integration || balance || load),
  },
});
