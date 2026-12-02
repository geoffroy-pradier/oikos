import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { closeCityDb, setUpCity } from './city-fixtures';
import { citySection, expectNoHorizontalScroll, foundHouseForm, signIn } from './helpers';
import { LEAGUE_NAME, SCORES, setUpLeague } from './league-fixtures';

// Ligues et conflits de l'onglet Cité (#743) : la ligue des Cyclades, fondée par Kallistè, et un embargo fini,
// résolu par des scores. Aucun conflit en cours dans la base partagée (voir `setUpLeague`).
test.afterAll(closeCityDb);

async function openCity(page: Page) {
  const id = randomUUID();
  const houseName = `Agora ${[...id.replace(/[^a-f]/g, '')].slice(0, 8).join('')}`;
  await signIn(page, `e2e-${id}@example.test`);
  await foundHouseForm(page, houseName);
  await expect(page.getByRole('heading', { name: `Maison ${houseName}` })).toBeVisible();
  await setUpCity(houseName, 'metic');
  await setUpLeague();
  await page.getByRole('link', { name: 'Cité' }).click();
}

test('la ligue de la cité : hégémon, membres, trésor, tarif et élection, sans bouton pour un métèque', async ({
  page,
}) => {
  await openCity(page);
  await citySection(page, 'Ligue');
  const panel = page.getByRole('tabpanel', { name: 'Ligue' });
  await expect(panel.getByRole('heading', { name: `Ligue « ${LEAGUE_NAME} »` })).toBeVisible();
  await expect(panel.getByText(/^Cité hégémon\s: Kallistè \(votre cité\)$/)).toBeVisible();
  await expect(
    panel.getByRole('list', { name: 'Cités membres' }).getByRole('listitem'),
  ).toHaveCount(1);
  await expect(panel.getByText(/^Trésor de la ligue\s: /)).toBeVisible();
  await expect(
    panel.getByText(/^Aucune remise du droit de port|^Droit de port réduit de /),
  ).toBeVisible();
  await expect(panel.getByText("Aucune élection de l'hégémon n'est ouverte.")).toBeVisible();
  await expect(panel.getByRole('button')).toHaveCount(0);
  await expectNoHorizontalScroll(page);
});

test('les conflits : un embargo fini dit son issue, ses camps et ses scores, au clavier', async ({
  page,
}) => {
  await openCity(page);
  const tab = page.getByRole('tab', { name: 'Conflits', exact: true });
  await tab.focus();
  await page.keyboard.press('Enter');
  await expect(tab).toHaveAttribute('aria-selected', 'true');
  const panel = page.getByRole('tabpanel', { name: 'Conflits' });
  await expect(panel.getByText(/^Le score d'un camp reste secret/)).toBeVisible();
  const card = panel
    .getByRole('listitem')
    .filter({ hasText: 'Fini au terme de ses jours.' })
    .first();
  await expect(card.getByRole('heading', { name: 'Embargo' })).toBeVisible();
  await expect(card.getByText(`Kallistè (${LEAGUE_NAME})`, { exact: true })).toBeVisible();
  await expect(
    card.getByText(
      new RegExp(
        `^Scores\\s: 1\\s200 contre ${SCORES.target}\\s; vainqueur\\s: le camp qui déclare\\s; tribut\\s: 0 obole\\.$`,
      ),
    ),
  ).toBeVisible();
  await expectNoHorizontalScroll(page);
});
