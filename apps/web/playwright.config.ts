import { execSync } from 'node:child_process';
import { createECDH, randomBytes } from 'node:crypto';
import { defineConfig, devices } from '@playwright/test';
import { serviceRoleUrl } from '@oikos/db';

// Les adresses et clés de Supabase local sont lues à l'exécution : rien n'est écrit dans le dépôt.
const status = JSON.parse(
  execSync('pnpm exec supabase status --output json --workdir ../../packages/db', {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  }),
) as Record<string, string>;
const need = (key: string) => {
  const value = status[key];
  if (!value) throw new Error(`Supabase local : ${key} introuvable. Lancer \`pnpm db:start\`.`);
  return value;
};
process.env['MAILPIT_URL'] = need('MAILPIT_URL');
// Les tests de bout en bout font avancer le temps de jeu directement en base.
process.env['DATABASE_URL'] = need('DB_URL');

export default defineConfig({
  testDir: './e2e',
  forbidOnly: !!process.env['CI'],
  retries: process.env['CI'] ? 1 : 0,
  reporter: 'list',
  // Contrôle visuel (#700) : tolérance faible ; animations et curseur figés par Playwright.
  expect: { toHaveScreenshot: { maxDiffPixelRatio: 0.001, animations: 'disabled', caret: 'hide' } },
  // Service worker bloqué par défaut : une page qu'il contrôle peut échapper à `page.route`, et un
  // test qui simule une réponse perdue voit alors la vraie réponse. Seul le test d'installation le
  // laisse actif (`onboarding.spec.ts`).
  use: {
    baseURL: 'http://127.0.0.1:5173',
    // Une trace n'est enregistrée qu'au nouvel essai d'un test qui a échoué en `ci` : un test instable
    // laisse ainsi de quoi établir sa cause, sans payer l'enregistrement sur chaque test.
    trace: 'on-first-retry',
    locale: 'fr-FR',
    serviceWorkers: 'block',
  },
  // Définition de terminé : utilisable à 360 px (téléphone) comme à 1 440 px (ordinateur).
  projects: [
    {
      name: 'mobile-360',
      use: { ...devices['Desktop Chrome'], viewport: { width: 360, height: 740 } },
    },
    {
      name: 'desktop-1440',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
    },
  ],
  webServer: [
    {
      command: 'pnpm --filter @oikos/api dev',
      url: 'http://127.0.0.1:8787/api/health',
      reuseExistingServer: !process.env['CI'],
      env: {
        // L'API tourne sous le rôle de service, comme en production.
        DATABASE_URL: serviceRoleUrl(need('DB_URL')),
        SUPABASE_URL: need('API_URL'),
        API_PORT: '8787',
        // Boutique (#755) : le fournisseur factice, au secret tiré au hasard à chaque lancement ; aucun secret réel.
        PAYMENT_PROVIDER: 'fake',
        PAYMENT_FAKE_SECRET: randomBytes(32).toString('hex'),
        PAYMENT_PUBLIC_URL: 'http://127.0.0.1:8787',
      },
    },
    {
      // Construction de production servie en prévisualisation : c'est elle qui porte le service worker.
      command: 'pnpm exec vite build && pnpm exec vite preview --host 127.0.0.1',
      url: 'http://127.0.0.1:5173',
      reuseExistingServer: !process.env['CI'],
      env: {
        VITE_SUPABASE_URL: need('API_URL'),
        // Notifications (#760) : une clé publique VAPID de passage, pour que les Réglages proposent l'abonnement ;
        // aucun envoi ne part en test, la clé privée n'existe pas.
        VITE_VAPID_PUBLIC_KEY: createECDH('prime256v1').generateKeys().toString('base64url'),
        VITE_SUPABASE_PUBLISHABLE_KEY: need('PUBLISHABLE_KEY'),
      },
    },
  ],
});
