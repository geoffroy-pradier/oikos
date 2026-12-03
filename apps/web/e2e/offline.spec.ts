import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { expectNoHorizontalScroll, foundHouseForm, signIn } from './helpers';

// Hors ligne (#1479) : les dernières lectures restent consultables et l'écran dit que l'écriture est coupée.
// L'appareil perd le réseau sans recharger la page (`context.setOffline`) : on navigue dans l'application, dont
// les écrans relisent leurs vues, et la lecture en échec rend la dernière lecture réussie de l'appareil.
test('hors ligne : dernières lectures consultables, bandeau d’écriture coupée, retour de la connexion', async ({
  page,
  context,
}) => {
  const id = randomUUID();
  const houseName = `Hors ligne ${[...id.replace(/[^a-f]/g, '')].slice(0, 8).join('')}`;
  await signIn(page, `e2e-${id}@example.test`);
  await foundHouseForm(page, houseName);
  await expect(page.getByRole('heading', { name: `Maison ${houseName}` })).toBeVisible();

  // En ligne : l'écran des comptes lit son bilan, qui est gardé sur l'appareil.
  await page.getByRole('link', { name: 'Comptes', exact: true }).click();
  const accounts = page.getByRole('heading', { name: `Comptes de la maison ${houseName}` });
  await expect(accounts).toBeVisible();
  const balance = page.getByRole('region', { name: 'Bilan', exact: true });
  await expect(balance).toBeVisible();
  // Les lectures de l'écran (bilan, stocks, compte de résultat, flux) sont toutes faites, donc gardées, avant la coupure.
  await expect(page.locator('main [aria-busy="true"]')).toHaveCount(0);
  const online = await balance.innerText();
  await expect(page.getByRole('status').filter({ hasText: 'hors ligne' })).toHaveCount(0);

  // On quitte l'écran en ligne, puis le réseau tombe.
  await page.getByRole('link', { name: 'Finances', exact: true }).click();
  await context.setOffline(true);
  const notice = page.getByRole('status').filter({ hasText: 'Vous êtes hors ligne' });
  await expect(notice).toBeVisible();
  await expect(notice).toContainText('Les actions sont coupées');
  await expectNoHorizontalScroll(page);

  // Hors ligne : l'écran des comptes se rouvre sur les dernières données lues, sans message d'échec de lecture.
  await page.getByRole('link', { name: 'Comptes', exact: true }).click();
  await expect(accounts).toBeVisible();
  await expect(balance).toBeVisible();
  expect(await balance.innerText()).toBe(online);
  await expect(page.getByRole('alert').filter({ hasText: /\S/ })).toHaveCount(0);

  // Retour de la connexion : le bandeau disparaît.
  await context.setOffline(false);
  await expect(notice).toHaveCount(0);
});
