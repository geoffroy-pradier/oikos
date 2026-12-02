import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { expectNoHorizontalScroll, foundHouseForm, seriousViolations, signIn } from './helpers';

// Écran Boutique (9, #755), de bout en bout contre le fournisseur factice (`PAYMENT_PROVIDER=fake`, config Playwright) :
// chaque test crée son propre compte, et ne touche à aucune donnée d'un autre.
async function openShop(page: Page, label: string) {
  const id = randomUUID();
  const houseName = `${label} ${[...id.replace(/[^a-f]/g, '')].slice(0, 8).join('')}`;
  await signIn(page, `e2e-${id}@example.test`);
  await foundHouseForm(page, houseName);
  await expect(page.getByRole('heading', { name: `Maison ${houseName}` })).toBeVisible();
  // Réglages puis Boutique, au clavier.
  await page.getByRole('button', { name: 'Réglages' }).focus();
  await page.keyboard.press('Enter');
  const link = page
    .getByRole('dialog', { name: 'Réglages' })
    .getByRole('link', { name: /^Boutique/ });
  await link.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Boutique' })).toBeVisible();
}

test('Boutique : acheter un blason au fournisseur factice, le porter, puis le retrouver après rechargement', async ({
  page,
}) => {
  await openShop(page, 'Acheteuse');
  await expect(page.getByText("Aucun achat ne donne d'avantage de jeu")).toBeVisible();
  const star = 'Étoile à seize rais';
  await expect(page.getByRole('heading', { name: 'Abonnement Mécène' })).toBeVisible();
  expect(await seriousViolations(page)).toEqual([]);
  await expectNoHorizontalScroll(page);

  await page.getByRole('button', { name: `Acheter : ${star}` }).focus();
  await page.keyboard.press('Enter');
  const sheet = page.getByRole('dialog', { name: `Acheter : ${star}` });
  await sheet.getByRole('button', { name: 'Continuer' }).click();
  await expect(sheet.getByText(/Conditions de vente\s:\sprix en euros/)).toBeVisible();
  await expect(sheet.getByText(/Droit de rétractation\s:\sen payant/)).toBeVisible();
  await expectNoHorizontalScroll(page);

  // Le paiement se fait sur la page du fournisseur, dans un autre onglet.
  const opened = page.context().waitForEvent('page');
  await sheet.getByRole('button', { name: /^Payer/ }).click();
  const payment = await opened;
  await payment.getByRole('button', { name: 'Payer', exact: true }).click();
  await expect(payment.getByRole('status')).toContainText('Paiement accepté');
  await payment.close();

  await sheet.getByRole('button', { name: 'Vérifier mon paiement' }).click();
  await expect(sheet.getByText('Paiement reçu')).toBeVisible();
  await sheet.getByRole('button', { name: 'Fermer' }).click();
  // Le droit est possédé : plus d'achat de ce cosmétique (#1317).
  await expect(page.getByRole('button', { name: `Acheter : ${star}` })).toHaveCount(0);
  await expect(page.getByText('Déjà possédé')).toBeVisible();

  await page.getByRole('tab', { name: 'Mes achats' }).click();
  await expect(page.getByText(new RegExp(`${star}\\s:\\ssans fin`))).toBeVisible();
  await page.getByRole('radio', { name: star }).click();
  await expect(page.getByRole('radio', { name: star })).toBeChecked();

  await page.reload();
  await page.getByRole('tab', { name: 'Mes achats' }).click();
  await expect(page.getByRole('radio', { name: star })).toBeChecked();
  await page.getByRole('tab', { name: 'Cité' }).click();
  // La cité est partagée avec d'autres comptes : on vérifie l'onglet, pas son contenu.
  await expect(page.getByRole('heading', { name: 'Ornements de Kallistè' })).toBeVisible();
  expect(await seriousViolations(page)).toEqual([]);
});

test('Boutique : un compte mineur voit les offres sans bouton d’achat, et l’écran dit pourquoi', async ({
  page,
}) => {
  await openShop(page, 'Mineure');
  await page.getByRole('button', { name: 'Réglages' }).click();
  const section = page
    .getByRole('dialog', { name: 'Réglages' })
    .getByRole('region', { name: 'Naissance déclarée' });
  await section.getByLabel('Mois de naissance').selectOption('1');
  await section.getByLabel('Année de naissance').selectOption('2011');
  await section.getByRole('button', { name: 'Corriger ma naissance' }).click();
  await expect(section.getByText('Votre déclaration est corrigée.')).toBeVisible();

  await page.goto('/boutique');
  await expect(page.getByText('Achats réservés aux comptes majeurs')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Abonnement Mécène' })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Acheter/ })).toHaveCount(0);
  expect(await seriousViolations(page)).toEqual([]);
  await expectNoHorizontalScroll(page);
});
