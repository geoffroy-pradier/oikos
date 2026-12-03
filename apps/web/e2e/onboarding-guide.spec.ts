import { randomUUID } from 'node:crypto';
import { createConfigLoader } from '@oikos/config';
import { createDb } from '@oikos/db';
import { npcDemand } from '@oikos/engine';
import { createRng } from '@oikos/sim';
import { expect, test, type Page } from '@playwright/test';
import { sql } from 'kysely';
import {
  acquireSite,
  expectNoHorizontalScroll,
  fillOrder,
  foundHouseForm,
  placeOrder,
  signIn,
} from './helpers';

// Accueil guidé (#1473) : un compte neuf, IA coupée (configuration initiale), à 360 px et au clavier, mène de son
// site de départ à sa première vente guidé par le bandeau, sans que celui-ci bloque la moindre commande.
const db = createDb(process.env['DATABASE_URL'] ?? '');
test.afterAll(() => db.destroy());
const MOBILE_ONLY = 'parcours joué à 360 px';

const banner = (page: Page) => page.getByRole('region', { name: 'Vos premiers pas' });

async function newHouse(page: Page) {
  const id = randomUUID();
  const houseName = `Accueil ${[...id.replace(/[^a-f]/g, '')].slice(0, 8).join('')}`;
  await signIn(page, `e2e-${id}@example.test`);
  await foundHouseForm(page, houseName);
  await expect(page.getByRole('heading', { name: `Maison ${houseName}` })).toBeVisible();
  return houseName;
}

/** Fait passer `minutes` de temps de jeu sur les sites de la maison (garde de la base levée le temps du test). */
async function elapse(houseName: string, minutes: number) {
  await db.transaction().execute(async (trx) => {
    await sql`alter table game.sites disable trigger sites_guard`.execute(trx);
    await sql`update game.sites set created_at = created_at - ${`${minutes} minutes`}::interval,
      cycle_started_at = cycle_started_at - ${`${minutes} minutes`}::interval
      where house_id = (select id from game.houses where name = ${houseName})`.execute(trx);
    await sql`alter table game.sites enable trigger sites_guard`.execute(trx);
  });
}

/** Le moteur joue la demande des PNJ sur le monde de test. */
async function npcsBuy() {
  const { config } = await createConfigLoader(db).at(new Date());
  await db.transaction().execute((trx) =>
    npcDemand.run({
      trx,
      worldId: '01900000-0000-7000-8000-000000000001',
      index: 0,
      scheduledAt: new Date(),
      config,
      rng: createRng('e2e'),
      dailyClose: false,
      seasonSwitch: false,
      catchUp: false,
    }),
  );
}

/** Tient un verrou de session : une seule suite à la fois touche au carnet du monde de test. */
function alone<T>(section: () => Promise<T>): Promise<T> {
  return db.connection().execute(async (connection) => {
    await sql`select pg_advisory_lock(hashtext('e2e:market'))`.execute(connection);
    try {
      return await section();
    } finally {
      await sql`select pg_advisory_unlock(hashtext('e2e:market'))`.execute(connection);
    }
  });
}

test('de la Maison à la première vente : le bandeau guide les trois gestes, au clavier, à 360 px', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile-360', MOBILE_ONLY);
  test.setTimeout(180_000);
  const houseName = await newHouse(page);

  // Étape 1 : le bandeau est sur la Maison, avec un lien vers l'écran Sites, ouvert au clavier.
  await expect(banner(page)).toContainText('Étape 1 sur 3');
  await expectNoHorizontalScroll(page);
  await page.getByRole('link', { name: "Ouvrir l'écran Sites" }).press('Enter');
  await expect(page.getByRole('heading', { name: 'Sites', level: 1 })).toBeVisible();
  // Sur l'écran visé, plus de lien vers lui-même.
  await expect(banner(page)).toContainText('Étape 1 sur 3');
  await expect(banner(page).getByRole('link')).toHaveCount(0);

  // Le bandeau ne bloque rien : le deuxième site s'acquiert par sa feuille, et le bandeau passe à l'étape 2.
  await acquireSite(page, /^Champ de blé/);
  await expect(banner(page)).toContainText('Étape 2 sur 3');

  // Étape 2 : un cycle écoulé, la récolte se fait d'un geste au clavier.
  await elapse(houseName, 480);
  await page.reload();
  await expect(banner(page)).toContainText('Étape 2 sur 3');
  await page
    .getByRole('button', { name: /^Tout récolter/ })
    .first()
    .press('Enter');
  await expect(banner(page)).toContainText('Étape 3 sur 3');
  await expectNoHorizontalScroll(page);

  // Étape 3 : le lien mène à l'agora, où la vente se dépose.
  await page.getByRole('link', { name: "Ouvrir l'écran Agora" }).press('Enter');
  await expect(page.getByRole('heading', { name: /^Agora de / })).toBeVisible();
  await expect(banner(page).getByRole('link')).toHaveCount(0);
  await alone(async () => {
    await fillOrder(page, 'Vendre', 10, 2);
    await page.keyboard.press('Enter');
    await placeOrder(page);
    await expect(page.getByRole('status').filter({ hasText: 'Vente déposée' })).toBeVisible();
    // Déposée n'est pas vendue : le bandeau attend encore la vente.
    await expect(banner(page)).toContainText('Étape 3 sur 3');
    // Les PNJ achètent au tick : la vente est servie, le bandeau a rempli son office.
    await expect(async () => {
      await npcsBuy();
      await page.reload();
      await expect(page.getByRole('heading', { name: /^Agora de / })).toBeVisible();
      await expect(banner(page)).toHaveCount(0, { timeout: 2000 });
    }).toPass({ timeout: 20_000 });
  });
  await expectNoHorizontalScroll(page);
});

test('le bandeau se masque au clavier, sur chaque écran, et le reste après rechargement', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile-360', MOBILE_ONLY);
  await newHouse(page);
  for (const path of ['/', '/sites', '/agora']) {
    await page.goto(path);
    await expect(banner(page)).toBeVisible();
  }
  // L'écran en cours (agora) : « Masquer » est atteint et activé au clavier.
  await banner(page).getByRole('button', { name: 'Masquer' }).press('Enter');
  await expect(banner(page)).toHaveCount(0);
  await expect(page.getByRole('heading', { name: /^Agora de / })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: /^Agora de / })).toBeVisible();
  await expect(banner(page)).toHaveCount(0);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: /^Bonjour, Maison / })).toBeVisible();
  await expect(banner(page)).toHaveCount(0);
});
