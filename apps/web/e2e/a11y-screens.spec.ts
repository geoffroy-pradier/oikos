import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { ARCHON_NAME, closeCityDb, setUpCity } from './city-fixtures';
import { citySection, foundHouseForm, seriousViolations, signIn } from './helpers';

/**
 * Accessibilité de chaque écran du jeu (#1478, docs/specs/10-ux-ui.md, Exigences) : toutes les routes, chaque
 * sous-onglet de la Cité, de la Carte et de la Boutique, dans les deux thèmes, sans violation grave des règles
 * WCAG A et AA d'axe. Les projets Playwright rejouent le parcours à 360 et à 1 440 px. Une maison citoyenne de
 * Kallistè, la scène de cité de `city-fixtures.ts` ; aucune image de référence (voir `visual.spec.ts` pour cela).
 * Un écran qui échoue ne coupe pas le parcours : toutes les violations sont rapportées d'un coup.
 */
test.afterAll(closeCityDb);
test.setTimeout(240_000);

const SCHEMES = ['light', 'dark'] as const;

/** Contrôle l'écran affiché dans chaque thème ; `reload` : hors de la coquille, le thème n'est lu qu'au chargement. */
async function audit(page: Page, screen: string, { reload = false } = {}) {
  for (const scheme of SCHEMES) {
    await page.emulateMedia({ colorScheme: scheme });
    if (reload) await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-theme', scheme);
    await page.evaluate(() => document.fonts.ready);
    expect.soft(await seriousViolations(page), `${screen}, thème ${scheme}`).toEqual([]);
  }
}

/** Ouvre un écran par son adresse, attend son titre et la fin des lectures, puis le contrôle. */
async function visit(page: Page, path: string, screen: string) {
  await page.goto(path);
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
  await page.waitForLoadState('networkidle');
  await audit(page, screen);
}

test('chaque écran du jeu est sans violation AA grave, thèmes clair et sombre', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await audit(page, 'connexion', { reload: true });

  const id = randomUUID();
  const houseName = `Accès ${[...id.replace(/[^a-f]/g, '')].slice(0, 8).join('')}`;
  await signIn(page, `e2e-${id}@example.test`);
  await foundHouseForm(page, houseName);
  await expect(page.getByRole('heading', { name: `Maison ${houseName}` })).toBeVisible();
  await setUpCity(houseName, 'citizen');

  // Maison, puis ses rubriques.
  for (const [path, screen] of [
    ['/', 'maison'],
    ['/sites', 'sites'],
    ['/personnel', 'personnel'],
    ['/immobilier', 'immobilier'],
    ['/comptes', 'comptes'],
    ['/finances', 'finances'],
  ] as const)
    await visit(page, path, screen);

  // Carte : les deux calques.
  await visit(page, '/carte', 'carte, routes');
  await page.getByRole('tab', { name: 'Terroirs', exact: true }).click();
  await audit(page, 'carte, terroirs');

  // Agora et ses rubriques, puis messages.
  for (const [path, screen] of [
    ['/agora', 'agora'],
    ['/agora/marchands', 'marchands'],
    ['/agora/banques', 'banques'],
    ['/messages', 'messages'],
  ] as const)
    await visit(page, path, screen);

  // Cité : chaque pastille, le panneau choisi étant le seul affiché.
  await visit(page, '/cite', 'cité');
  for (const section of [
    'Vie politique',
    'Assemblée',
    'Liturgies',
    'Ostracisme',
    'Trésor',
    'Ligue',
    'Conflits',
    'Événements',
    'Chronique',
    'Jeux',
  ]) {
    await citySection(page, section);
    await audit(page, `cité, ${section}`);
  }
  // Fiche publique : depuis la vie politique, le lien vers la fiche de l'archonte.
  await citySection(page, 'Vie politique');
  await page.getByRole('link', { name: `Voir la fiche de ${ARCHON_NAME}` }).click();
  await expect(page.getByRole('heading', { level: 1, name: ARCHON_NAME })).toBeVisible();
  await audit(page, 'fiche de maison');

  await visit(page, '/cite/temple', 'temple');
  await visit(page, '/cite/liturgie', 'liturgie');

  // Boutique : chaque pastille.
  await visit(page, '/boutique', 'boutique');
  for (const tab of ['Offres', 'Mes achats', 'Cité']) {
    await page.getByRole('tab', { name: tab, exact: true }).click();
    await audit(page, `boutique, ${tab}`);
  }

  // Adresse inconnue.
  await visit(page, '/adresse-inconnue', 'introuvable');
});
