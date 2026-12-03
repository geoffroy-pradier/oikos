import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { expectNoHorizontalScroll, foundHouseForm, signIn } from './helpers';

// Aide contextuelle (#1475) : la feuille d'aide de chaque écran s'ouvre et se ferme au clavier, et ne fait
// déborder aucun écran à 360 px, même avec une police agrandie à 260 %.
const MOBILE_ONLY = 'parcours joué à 360 px';
const HELP = 'Aide sur cet écran';

async function newHouse(page: Page) {
  const id = randomUUID();
  const houseName = `Aide ${[...id.replace(/[^a-f]/g, '')].slice(0, 8).join('')}`;
  await signIn(page, `e2e-${id}@example.test`);
  await foundHouseForm(page, houseName);
  await expect(page.getByRole('heading', { name: `Maison ${houseName}` })).toBeVisible();
}

/** Tab jusqu'au bouton d'aide : le clavier l'atteint sans souris. */
async function tabToHelp(page: Page) {
  for (let step = 0; step < 40; step += 1) {
    await page.keyboard.press('Tab');
    const name = await page.evaluate(() => document.activeElement?.getAttribute('aria-label'));
    if (name === HELP) return;
  }
  throw new Error(`Le bouton « ${HELP} » n'est pas atteint à la tabulation.`);
}

test("la feuille d'aide s'ouvre au clavier, se ferme par Échap et rend le foyer au bouton", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile-360', MOBILE_ONLY);
  await newHouse(page);
  await tabToHelp(page);
  await page.keyboard.press('Enter');
  const sheet = page.getByRole('dialog', { name: 'Aide' });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole('term').first()).toBeVisible();
  await expectNoHorizontalScroll(page);
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await expect(page.getByRole('button', { name: HELP })).toBeFocused();
});

test('Maison et Agora, feuille ouverte ou non, ne débordent pas à 360 px ni avec la police à 260 %', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile-360', MOBILE_ONLY);
  await newHouse(page);
  for (const path of ['/', '/agora']) {
    await page.goto(path);
    await page.addStyleTag({ content: 'html { font-size: 260% !important; }' });
    await expect(page.getByRole('button', { name: HELP })).toBeVisible();
    // Maison : la courbe de trésorerie n'arrive qu'avec la lecture des chiffres ; on mesure donc aussi après elle.
    if (path === '/') await expect(page.getByText('sur 7 jours')).toBeVisible();
    await expectNoHorizontalScroll(page);
    await page.getByRole('button', { name: HELP }).press('Enter');
    await expect(page.getByRole('dialog', { name: 'Aide' })).toBeVisible();
    await expectNoHorizontalScroll(page);
    await page.keyboard.press('Escape');
  }
});
