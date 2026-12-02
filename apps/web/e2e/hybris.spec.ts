import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { expectNoHorizontalScroll, foundHouseForm, signIn } from './helpers';

// Écran de l'Hybris et des présages (#736) : la base de l'essai n'a ni palier ni présage (aucun moteur n'y joue de
// clôture, bien que la configuration initiale fasse monter la jauge depuis #765), les lectures `my_hubris_tier` et
// `my_omens` sont donc figées, au nom de la maison de l'essai. Rien n'est écrit en base hors la fondation de la maison.
// À 360 px comme à 1 440 px (projets de la configuration), au clavier.
const SMOKE = 'Une fumée sombre monte du port, et les prêtres se taisent.';

/** Figées : le palier « Démesurée » et les présages donnés, rendus pour la maison demandée par la lecture. */
async function freeze(page: Page, omens: (houseId: string) => object[]) {
  const houseId = (url: string) =>
    new URL(url).searchParams.get('house_id')?.replace(/^eq\./, '') ?? '';
  await page.route(/\/rest\/v1\/my_hubris_tier\?/, (route) =>
    route.fulfill({ json: [{ house_id: houseId(route.request().url()), tier: 3 }] }),
  );
  await page.route(/\/rest\/v1\/my_omens\?/, (route) =>
    route.fulfill({ json: omens(houseId(route.request().url())) }),
  );
}

const omen = (house_id: string, extra: object = {}) => ({
  id: '01900000-0000-7000-8000-0000000f0736',
  house_id,
  text_fr: SMOKE,
  text_en: 'Dark smoke rises from the harbour, and the priests fall silent.',
  omen_day: 20_000,
  due_day: 20_003,
  outcome: null,
  model: null,
  oboles: null,
  good_id: null,
  quantity: null,
  resumes_at: null,
  ...extra,
});

test('présage en cours : alerte du tableau de bord, puis l’Hybris au temple, au clavier', async ({
  page,
}) => {
  await freeze(page, (house) => [
    omen(house),
    omen(house, {
      id: '01900000-0000-7000-8000-0000000f0735',
      omen_day: 19_000,
      due_day: 19_003,
      text_fr: 'Les prêtres chuchotent un procès.',
      outcome: 'struck',
      model: 'lawsuit',
      oboles: 120,
    }),
  ]);
  const id = randomUUID();
  const houseName = `Orgueil ${[...id.replace(/[^a-f]/g, '')].slice(0, 8).join('')}`;
  await signIn(page, `e2e-${id}@example.test`);
  await foundHouseForm(page, houseName);
  await expect(page.getByRole('heading', { name: `Maison ${houseName}` })).toBeVisible();

  // Tableau de bord : l'alerte mène au temple, qu'on ouvre au clavier.
  const alert = page.getByRole('link', { name: /Un présage de Némésis vous a été envoyé/ });
  await expect(alert).toBeVisible();
  await expectNoHorizontalScroll(page);
  await alert.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: /^Temple de / })).toBeVisible();

  // Palier en mots, jamais en chiffres ; ce qui le fait monter et descendre.
  const section = page.getByTestId('hubris-card');
  await expect(page.getByRole('heading', { name: 'Hybris et présages' })).toBeVisible();
  await expect(page.getByText('Démesurée', { exact: true })).toBeVisible();
  await expect(page.getByText(/Ce qui la fait monter\./)).toBeVisible();
  await expect(page.getByText(/Ce qui la fait baisser\./)).toBeVisible();
  await expect(section).not.toContainText(/\b3\b/);

  // Présage reçu, son échéance et le moyen de l'éviter, en texte brut ; la sanction passée, avec son effet.
  await expect(page.getByText(SMOKE, { exact: true })).toBeVisible();
  await expect(page.getByText(/^Némésis tranchera au plus tard le /)).toBeVisible();
  await expect(page.getByText(/^Pour l'éviter, faites redescendre/)).toBeVisible();
  await expect(page.getByText(/^Procès\s: une amende de /)).toBeVisible();
  await expectNoHorizontalScroll(page);
});

test('sans présage, pas d’alerte ; le temple dit le palier le plus bas', async ({ page }) => {
  await page.route(/\/rest\/v1\/my_hubris_tier\?/, (route) => route.fulfill({ json: [] }));
  await page.route(/\/rest\/v1\/my_omens\?/, (route) => route.fulfill({ json: [] }));
  const id = randomUUID();
  const houseName = `Sages ${[...id.replace(/[^a-f]/g, '')].slice(0, 8).join('')}`;
  await signIn(page, `e2e-${id}@example.test`);
  await foundHouseForm(page, houseName);
  await expect(page.getByRole('heading', { name: `Maison ${houseName}` })).toBeVisible();
  await expect(page.getByText(/présage de Némésis/)).toHaveCount(0);
  await page.goto('/cite/temple');
  await expect(page.getByText('Sereine', { exact: true })).toBeVisible();
  await expect(page.getByText('Aucun présage en cours.')).toBeVisible();
  await expectNoHorizontalScroll(page);
});
