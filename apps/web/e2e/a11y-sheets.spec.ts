import { randomUUID } from 'node:crypto';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { archonScenario, closeCityDb, setUpCity } from './city-fixtures';
import { citySection, foundHouseForm, KALLISTE_ID, seriousViolations, signIn } from './helpers';

/**
 * Parcours au clavier des feuilles principales du jeu (#1478) : ouverture par Entrée, foyer dans la feuille et qui
 * n'en sort pas à la tabulation (dans les deux sens), absence de violation AA grave dans les deux thèmes, Échap
 * qui ferme, foyer rendu au bouton déclencheur. La gestion du foyer vit dans `Modal` (`packages/ui`) : ses cas
 * limites (autoFocus, Fermer, voile) sont couverts en Vitest par `modal.test.tsx` ; ces tests en vérifient le
 * montage réel dans chaque feuille. Un test par feuille, une maison neuve chacun.
 */
test.afterAll(closeCityDb);

async function newHouse(
  page: Page,
  options: { cityId?: string; role?: 'citizen' | 'archon' } = {},
) {
  const id = randomUUID();
  const houseName = `Feuille ${[...id.replace(/[^a-f]/g, '')].slice(0, 8).join('')}`;
  await signIn(page, `e2e-${id}@example.test`);
  await foundHouseForm(
    page,
    houseName,
    options.cityId ? page.locator(`input[value="${options.cityId}"]`) : undefined,
  );
  await expect(page.getByRole('heading', { name: `Maison ${houseName}` })).toBeVisible();
  if (options.role) await setUpCity(houseName, options.role);
}

const focusInSheet = (page: Page) =>
  page.evaluate(() => document.activeElement?.closest('[role="dialog"]') !== null);

/** Ouvre la feuille au clavier depuis `trigger` et vérifie foyer, tabulation, axe, Échap et retour du foyer. */
async function sheetByKeyboard(page: Page, trigger: Locator) {
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'light' });
  await trigger.focus();
  await page.keyboard.press('Enter');
  const sheet = page.getByRole('dialog');
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'Fermer' })).toBeVisible();
  expect(await focusInSheet(page)).toBe(true);
  // La tabulation boucle dans la feuille, dans les deux sens, sans jamais rejoindre la page derrière le voile.
  for (const key of ['Tab', 'Shift+Tab']) {
    for (let step = 0; step < 14; step += 1) {
      await page.keyboard.press(key);
      expect(await focusInSheet(page), `${key}, pas ${step + 1}`).toBe(true);
    }
  }
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await expect(page.locator('html')).toHaveAttribute('data-theme', scheme);
    expect.soft(await seriousViolations(page), `feuille ouverte, thème ${scheme}`).toEqual([]);
  }
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await expect(trigger).toBeFocused();
}

test("la feuille d'ordre de l'agora se parcourt au clavier", async ({ page }) => {
  await newHouse(page);
  await page.goto('/agora');
  await sheetByKeyboard(page, page.getByRole('button', { name: 'Acheter', exact: true }));
});

test("la feuille d'acquisition d'un site se parcourt au clavier", async ({ page }) => {
  await newHouse(page);
  await page.goto('/sites');
  await sheetByKeyboard(page, page.getByRole('button', { name: 'Acquérir un site' }));
});

test("la feuille d'achat d'un bien immobilier se parcourt au clavier", async ({ page }) => {
  await newHouse(page);
  // Un bien à vendre dans la cité de la maison, lu figé : la base de l'essai peut n'en avoir aucun.
  await page.route(/\/rest\/v1\/city_properties\?/, (route) =>
    route.fulfill({
      json: [
        {
          id: '01900000-0000-7000-8000-0000000c0a11',
          city_id: KALLISTE_ID,
          size_id: 'townhouse',
          lot: 1,
          for_sale: true,
          condition: 10_000,
        },
      ],
    }),
  );
  await page.goto('/immobilier');
  await sheetByKeyboard(page, page.getByRole('button', { name: /^Acheter à la cité/ }).first());
});

test('la feuille de décret se parcourt au clavier', async ({ page }) => {
  await newHouse(page, { cityId: archonScenario.cityId, role: 'archon' });
  await page.getByRole('link', { name: 'Cité' }).click();
  await citySection(page, 'Assemblée');
  await sheetByKeyboard(page, page.getByRole('button', { name: 'Nouveau décret' }));
});
