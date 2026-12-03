import { randomUUID } from 'node:crypto';
import { createDb } from '@oikos/db';
import { expect, test } from '@playwright/test';
import { sql } from 'kysely';
import { expectNoHorizontalScroll, foundHouseForm, seriousViolations, signIn } from './helpers';

const db = createDb(process.env['DATABASE_URL'] ?? '');
test.afterAll(() => db.destroy());

// Naissance déclarée dans les Réglages (#1227) : lue par `my_birth`, corrigée vers un âge plus jeune par
// `account.correctBirth`, au clavier et sans défilement horizontal. La fondation déclare mars 2000 (`foundHouseForm`).
test('Réglages : voir sa naissance déclarée et la corriger vers un âge plus jeune, au clavier', async ({
  page,
}) => {
  const id = randomUUID();
  const houseName = `Naissance ${[...id.replace(/[^a-f]/g, '')].slice(0, 8).join('')}`;
  await signIn(page, `e2e-${id}@example.test`);
  await foundHouseForm(page, houseName);
  await expect(page.getByRole('heading', { name: `Maison ${houseName}` })).toBeVisible();

  const settings = page.getByRole('button', { name: 'Réglages' });
  await settings.focus();
  await page.keyboard.press('Enter');
  const sheet = page.getByRole('dialog', { name: 'Réglages' });
  const section = sheet.getByRole('region', { name: 'Naissance déclarée' });
  await expect(section.getByText('Déclarée : mars 2000.')).toBeVisible();
  await expect(section.getByText(/la vieillir passe par l'équipe/)).toBeVisible();
  expect(await seriousViolations(page)).toEqual([]);
  await expectNoHorizontalScroll(page);

  // Vieillir (février 2000) ou répéter la déclaration (mars 2000) est refusé, sans rien changer.
  const refused = section.getByText(/Seule l'équipe vieillit une déclaration/);
  for (const month of ['2', '3']) {
    await section.getByLabel('Mois de naissance').selectOption(month);
    await section.getByLabel('Année de naissance').selectOption('2000');
    await section.getByRole('button', { name: 'Corriger ma naissance' }).click();
    await expect(refused).toBeVisible();
  }
  await expect(section.getByText('Déclarée : mars 2000.')).toBeVisible();
});

test('Réglages : la correction vers un âge plus jeune est enregistrée et relue', async ({
  page,
}) => {
  const id = randomUUID();
  const houseName = `Rajeunie ${[...id.replace(/[^a-f]/g, '')].slice(0, 8).join('')}`;
  await signIn(page, `e2e-${id}@example.test`);
  await foundHouseForm(page, houseName);
  await expect(page.getByRole('heading', { name: `Maison ${houseName}` })).toBeVisible();

  await page.getByRole('button', { name: 'Réglages' }).click();
  const section = page
    .getByRole('dialog', { name: 'Réglages' })
    .getByRole('region', { name: 'Naissance déclarée' });
  await section.getByLabel('Mois de naissance').selectOption('5');
  await section.getByLabel('Année de naissance').selectOption('2005');
  await section.getByRole('button', { name: 'Corriger ma naissance' }).click();
  await expect(section.getByText('Votre déclaration est corrigée.')).toBeVisible();
  await expect(section.getByText('Déclarée : mai 2005.')).toBeVisible();

  // Rechargée, la déclaration vient de la base.
  await page.reload();
  await page.getByRole('button', { name: 'Réglages' }).click();
  await expect(
    page.getByRole('dialog', { name: 'Réglages' }).getByText('Déclarée : mai 2005.'),
  ).toBeVisible();
});

// Un compte sans déclaration (#1319) : la fondation en pose toujours une, on l'efface donc en base pour figurer un compte
// d'avant #750. Il la déclare depuis les Réglages, au clavier, par `account.declareBirth`, puis ne peut plus que la
// corriger.
test('Réglages : un compte sans déclaration déclare sa naissance, au clavier', async ({ page }) => {
  const id = randomUUID();
  const email = `e2e-${id}@example.test`;
  const houseName = `Déclarée ${[...id.replace(/[^a-f]/g, '')].slice(0, 8).join('')}`;
  await signIn(page, email);
  await foundHouseForm(page, houseName);
  await expect(page.getByRole('heading', { name: `Maison ${houseName}` })).toBeVisible();
  await sql`delete from game.birth_declarations
    where user_id = (select id from auth.users where email = ${email})`.execute(db);
  await page.reload();

  const settings = page.getByRole('button', { name: 'Réglages' });
  await settings.focus();
  await page.keyboard.press('Enter');
  const section = page
    .getByRole('dialog', { name: 'Réglages' })
    .getByRole('region', { name: 'Naissance déclarée' });
  await expect(section.getByText(/Aucune naissance n'est déclarée/)).toBeVisible();
  expect(await seriousViolations(page)).toEqual([]);
  await expectNoHorizontalScroll(page);

  // Trop jeune au fuseau du jeu : la commande refuse, rien n'est enregistré.
  const year = section.getByLabel('Année de naissance');
  await section.getByLabel('Mois de naissance').selectOption('6');
  await year.selectOption(String(new Date().getFullYear() - 10));
  const button = section.getByRole('button', { name: 'Déclarer ma naissance' });
  await button.focus();
  await page.keyboard.press('Enter');
  await expect(section.getByText(/Il faut avoir 15 ans révolus/)).toBeVisible();

  await year.selectOption('1990');
  await button.focus();
  await page.keyboard.press('Enter');
  await expect(section.getByText('Votre naissance est déclarée.')).toBeVisible();
  await expect(section.getByText('Déclarée : juin 1990.')).toBeVisible();
  await expect(section.getByRole('button', { name: 'Corriger ma naissance' })).toBeVisible();
  await expectNoHorizontalScroll(page);

  // Rechargée, la déclaration vient de la base, et le formulaire ne la corrige plus que vers un âge plus jeune.
  await page.reload();
  await page.getByRole('button', { name: 'Réglages' }).click();
  await expect(
    page.getByRole('dialog', { name: 'Réglages' }).getByText('Déclarée : juin 1990.'),
  ).toBeVisible();
});
