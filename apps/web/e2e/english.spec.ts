import { randomUUID } from 'node:crypto';
import { createDb } from '@oikos/db';
import { expect, test, type Page } from '@playwright/test';
import { sql } from 'kysely';
import {
  expectNoHorizontalScroll,
  fillOrder,
  foundHouseForm,
  KALLISTE_ID,
  mailText,
  placeOrderEn,
  signIn,
} from './helpers';

// Interface en anglais (#757) : la tranche de départ (connexion, fondation, récolte) et l'agora se jouent dans un
// navigateur anglophone, sans que la langue ait été choisie : celle du navigateur est celle du compte à sa première
// visite. Les formats suivent la langue, aucun mot français ne reste sur les écrans visités.
test.use({ locale: 'en-US' });

const db = createDb(process.env['DATABASE_URL'] ?? '');
test.afterAll(() => db.destroy());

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

const said = (page: Page, kind: 'status' | 'alert') =>
  page.getByRole(kind).filter({ hasText: /\S/ });

/**
 * Les mots français les plus courants de l'interface : articles, prépositions, verbes d'action, unités de la
 * monnaie et noms des onglets. Aucun n'est un mot anglais.
 */
const FRENCH =
  /(?<!\p{L})(le|la|les|des|une|un|du|au|aux|votre|vos|pour|avec|dans|sur|aucun|aucune|et|ou|est|sont|Récolter|Maison|Vendre|Acheter|drachmes?|oboles?|Blé|Cité|Carte|Réglages|Langue|Connexion|Trésorerie|Entretien)(?!\p{L})/iu;

/** Aucun mot français sur l'écran ouvert : le texte visible est lu en entier, mot par mot. */
async function expectNoFrench(page: Page, screen: string) {
  const text = await page.locator('body').innerText();
  const found = text.match(new RegExp(FRENCH.source, 'giu')) ?? [];
  expect(found, `mots français sur l'écran ${screen}`).toEqual([]);
}

async function foundHouse(page: Page) {
  const id = randomUUID();
  const houseName = `Fields ${[...id.replace(/[^a-f]/g, '')].slice(0, 8).join('')}`;
  const email = `e2e-${id}@example.test`;
  await signIn(page, email);
  await foundHouseForm(page, houseName, page.locator(`input[value="${KALLISTE_ID}"]`), 'en');
  await expect(page.getByRole('heading', { name: `House ${houseName}` })).toBeVisible();
  return { houseName, email };
}

test('tranche de départ en anglais : connexion, maison, récolte, onglets', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expectNoFrench(page, 'connexion');
  const { houseName, email } = await foundHouse(page);

  // Le courriel de connexion est dans la langue du compte, gabarit de Supabase Auth compris.
  const mail = await mailText(email);
  expect(mail).toContain('Sign in to OIKOS');
  expect(mail).not.toMatch(/Suivez ce lien|Se connecter/);

  // Dotation, premier site : montants et noms en anglais.
  await expect(page.getByText(/^500 drachmas$/)).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Wheat field' })).toBeVisible();
  await elapse(houseName, 480);
  await page.reload();
  await page.getByRole('button', { name: 'Collect: Wheat field' }).click();
  await expect(said(page, 'status')).toContainText('Harvest stored: 80 × Wheat.');
  await expect(page.getByText('Wheat: 80')).toBeVisible();
  await expectNoFrench(page, 'maison');
  await expectNoHorizontalScroll(page);

  // Un écran de chaque onglet : aucun mot français, pas de défilement horizontal.
  const nav = page.getByRole('navigation', { name: 'Main navigation' });
  await page.getByRole('link', { name: 'Sites', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Wheat field' })).toBeVisible();
  await expectNoFrench(page, 'sites');
  for (const tab of ['Map', 'Agora', 'City', 'Messages']) {
    await nav.getByRole('link', { name: new RegExp(`^${tab}`) }).click();
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
    await expectNoFrench(page, tab);
    await expectNoHorizontalScroll(page);
  }
});

test('agora en anglais : déposer une vente, la voir en attente, l’annuler', async ({ page }) => {
  const { houseName } = await foundHouse(page);
  await elapse(houseName, 480);
  await page.reload();
  await page.getByRole('button', { name: 'Collect: Wheat field' }).click();
  await expect(page.getByText('Wheat: 80')).toBeVisible();
  const nav = page.getByRole('navigation', { name: 'Main navigation' });
  await nav.getByRole('link', { name: 'Agora' }).click();
  await expect(page.getByRole('heading', { name: 'Agora of Kallistè' })).toBeVisible();

  // Saisie invalide, puis stock insuffisant, puis le dépôt, annoncés en anglais.
  await fillOrder(page, 'Sell', 'a lot', 2, 'en');
  await page.keyboard.press('Enter');
  await expect(said(page, 'alert')).toContainText('not valid');
  await page.getByLabel('Quantity', { exact: true }).fill('81');
  await page.keyboard.press('Enter');
  await expect(said(page, 'alert')).toContainText('Not enough free stock');
  await page.getByLabel('Quantity', { exact: true }).fill('80');
  await page.keyboard.press('Enter');
  await placeOrderEn(page);
  await expect(said(page, 'status')).toContainText('Sell order placed: 80 × Wheat at 2 obols.');
  await expect(page.getByText('Wheat: 80 of 80 at 2 obols')).toBeVisible();
  await expectNoFrench(page, 'agora');
  await expectNoHorizontalScroll(page);

  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Cancel the sale of 80 × Wheat at 2 obols' }).click();
  await expect(said(page, 'status')).toContainText(
    'Sale cancelled: 80 × Wheat back in free stock.',
  );
  await expect(page.getByRole('heading', { name: 'My resting orders' })).toBeVisible();
  await expectNoFrench(page, 'agora, ordre annulé');
});
