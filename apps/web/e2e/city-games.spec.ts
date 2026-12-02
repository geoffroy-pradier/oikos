import { randomUUID } from 'node:crypto';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { closeCityDb, setUpGamesResult } from './city-fixtures';
import {
  citySection,
  expectNoHorizontalScroll,
  foundHouseForm,
  settleAnimations,
  signIn,
} from './helpers';

// Onglet Cité, Jeux (#749) : le palmarès d'une Olympiade passée, d'où l'on gagne la fiche de la maison et ses
// titres, au clavier ; puis l'Olympiade en cours et le rang provisoire de la maison. À 360 px comme à 1 440 px.
test.afterAll(closeCityDb);

async function found(page: Page) {
  const id = randomUUID();
  const name = `Jeux ${[...id.replace(/[^a-f]/g, '')].slice(0, 8).join('')}`;
  await signIn(page, `e2e-${id}@example.test`);
  await foundHouseForm(page, name);
  await expect(page.getByRole('heading', { name: `Maison ${name}` })).toBeVisible();
  return name;
}
const EVENT = "Meilleur résultat d'exploitation";

test('le palmarès d’une Olympiade passée mène, au clavier, à la fiche et à son titre', async ({
  page,
}) => {
  const name = await found(page);
  const { number, rank } = await setUpGamesResult(name);
  await page.getByRole('link', { name: 'Cité' }).click();
  await citySection(page, 'Jeux');

  const card = page.locator('h3', { hasText: new RegExp(`^Olympiade ${number}$`) }).locator('..');
  await expect(card).toBeVisible();
  const row = card
    .getByRole('listitem')
    .filter({ hasText: `${rank}.` })
    .filter({ hasText: name });
  await expect(row).toHaveCount(1);
  await expect(card.getByRole('heading', { name: EVENT })).toBeVisible();
  // Jamais de score dans le palmarès.
  await expect(card.getByText(/score/i)).toHaveCount(0);
  await expectNoHorizontalScroll(page);

  const link = row.getByRole('link', { name, exact: true });
  await link.focus();
  await expect(link).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 1, name })).toBeFocused();
  const titles = page.getByRole('heading', { level: 2, name: 'Titres' }).locator('..');
  await expect(titles.getByRole('listitem')).toContainText([
    `Vainqueur ${EVENT}, Olympiade ${number}`,
  ]);
  await expectNoHorizontalScroll(page);
  await settleAnimations(page);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test('l’Olympiade en cours : jours restants et rang provisoire de la maison dans chaque épreuve', async ({
  page,
}) => {
  await found(page);
  await page.getByRole('link', { name: 'Cité' }).click();
  await citySection(page, 'Jeux');

  await expect(page.getByRole('heading', { name: /^Olympiade \d+ en cours$/ })).toBeVisible();
  await expect(page.getByText(/^Il reste \d+ jours? avant les Jeux\.$/)).toBeVisible();
  // Le classement est annoncé comme provisoire (le premier jour de l'Olympiade, comme n'étant pas commencé).
  await expect(
    page.getByText(
      /^(Classement provisoire, calculé à la lecture|C'est le premier jour de l'Olympiade)/,
    ),
  ).toBeVisible();
  const current = page.getByRole('heading', { name: /en cours$/ }).locator('..');
  const events = current.getByRole('listitem');
  await expect(events).toHaveCount(4);
  // Une maison neuve n'a rien produit : pas encore classée. La plus grande dépense de fêtes est celle de la cité.
  for (const event of [EVENT, "Plus d'heures de mer", 'Plus grande dépense de liturgies'])
    await expect(events.filter({ hasText: event })).toContainText('Pas encore classée');
  await expect(events.filter({ hasText: 'dépense de fêtes' })).toContainText(
    /Pas encore classée|Rang provisoire : \d+ sur \d+/,
  );
  await expectNoHorizontalScroll(page);
  await settleAnimations(page);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});
