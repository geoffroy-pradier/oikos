import { expect, test } from '@playwright/test';
import { auditThemes, enroll, grantSuperAdmin, signIn } from './helpers';

/**
 * Accessibilité de chaque écran d'Olympe (#1478) : connexion, second facteur, puis chaque module du
 * super-administrateur (la navigation en donne la liste), dans les deux thèmes, sans violation grave des règles
 * WCAG A et AA d'axe. Les projets Playwright rejouent le parcours à 360 et à 1 440 px. Aucune image de référence
 * (voir `visual.spec.ts`) ; les lectures sont celles de la base de l'essai, sans figer.
 */
test.setTimeout(180_000);

test('chaque écran d’Olympe est sans violation AA grave, thèmes clair et sombre', async ({
  page,
}, info) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Connexion à Olympe' })).toBeVisible();
  await auditThemes(page, 'connexion');

  const email = `olympe-a11y-${info.project.name}-${Date.now()}@example.test`;
  await signIn(page, email);
  await grantSuperAdmin(email);
  await expect(page.getByRole('heading', { name: 'Double authentification' })).toBeVisible();
  await auditThemes(page, 'double authentification');
  await enroll(page);

  const modules = page.getByRole('navigation', { name: 'Modules' });
  await expect(modules.getByRole('button').first()).toBeVisible();
  const names = await modules.getByRole('button').allInnerTexts();
  expect(names.length).toBeGreaterThanOrEqual(8);
  for (const raw of names) {
    const name = raw.trim();
    await modules.getByRole('button', { name, exact: true }).click();
    // Le titre de l'écran n'est pas toujours le nom du module (Animation : « Calendrier des événements »).
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
    await page.waitForLoadState('networkidle');
    await auditThemes(page, name);
  }
});
