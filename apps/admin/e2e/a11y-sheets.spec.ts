import { randomUUID } from 'node:crypto';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { auditThemes, enroll, grantSuperAdmin, seriousViolations, signIn } from './helpers';

/**
 * Parcours au clavier des feuilles de gestes d'Olympe (#1478) : ouverture par Entrée, foyer dans la feuille qui n'en
 * sort pas à la tabulation, axe dans les deux thèmes, Échap qui ferme, foyer rendu au bouton déclencheur. Le
 * Simulateur n'a pas son test : « Lancer une simulation » reste inactif tant que la base n'a aucune simulation. Son
 * foyer est celui du même composant `Sheet` (`packages/ui`, `modal.test.tsx`).
 */
const focusInSheet = (page: Page) =>
  page.evaluate(() => document.activeElement?.closest('[role="dialog"]') !== null);

async function sheetByKeyboard(page: Page, trigger: Locator) {
  await trigger.focus();
  await page.keyboard.press('Enter');
  const sheet = page.getByRole('dialog');
  await expect(sheet).toBeVisible();
  expect(await focusInSheet(page)).toBe(true);
  for (const key of ['Tab', 'Shift+Tab']) {
    for (let step = 0; step < 12; step += 1) {
      await page.keyboard.press(key);
      expect(await focusInSheet(page), `${key}, pas ${step + 1}`).toBe(true);
    }
  }
  expect.soft(await seriousViolations(page), 'feuille ouverte').toEqual([]);
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await auditThemes(page, 'page après la feuille');
}

async function signedIn(page: Page) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const email = `olympe-${randomUUID()}@example.test`;
  await signIn(page, email);
  await grantSuperAdmin(email);
  await enroll(page);
}

test('la feuille « Accorder un rôle » se parcourt au clavier', async ({ page }) => {
  await signedIn(page);
  await page
    .getByRole('navigation', { name: 'Modules' })
    .getByRole('button', { name: 'Accès', exact: true })
    .click();
  await expect(page.getByRole('heading', { name: 'Accès', level: 1 })).toBeVisible();
  await sheetByKeyboard(page, page.getByRole('button', { name: 'Accorder un rôle' }));
});

test('la feuille de confirmation de Modération se parcourt au clavier', async ({ page }) => {
  await signedIn(page);
  await page
    .getByRole('navigation', { name: 'Modules' })
    .getByRole('button', { name: 'Modération', exact: true })
    .click();
  await expect(page.getByRole('heading', { name: 'Modération', level: 1 })).toBeVisible();
  // Un signalement ajouté à la réponse de l'API, comme `moderation.spec.ts` : la file de l'essai peut être vide.
  await page.route('**/api/admin/reports', async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as { data: { queue: unknown[] } };
    const house = (name: string) => ({ houseId: randomUUID(), houseName: name });
    body.data.queue.unshift({
      world: 'archipel',
      reportedHouse: { id: randomUUID(), name: 'Alcméonides', userId: randomUUID() },
      channel: { id: randomUUID(), kind: 'city', city: 'kalliste' },
      message: {
        id: randomUUID(),
        ...house('Alcméonides'),
        body: 'Message signalé',
        createdAt: '2026-01-01T10:00:00.000Z',
        hiddenAt: null,
      },
      reports: [{ id: randomUUID(), reason: 'spam', createdAt: '2026-01-01T11:00:00.000Z' }],
      context: [],
    });
    await route.fulfill({ response, json: body });
  });
  await page.getByRole('button', { name: 'Actualiser' }).click();
  const entry = page.getByRole('listitem', { name: /^Message de la maison Alcméonides/ });
  await expect(entry).toBeVisible();
  await sheetByKeyboard(page, entry.getByRole('button', { name: 'Masquer le message' }));
});
