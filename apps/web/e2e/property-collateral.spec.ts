import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import {
  expectNoHorizontalScroll,
  foundHouseForm,
  KALLISTE_ID,
  seriousViolations,
  signIn,
} from './helpers';

// Prêt garanti par un logement (#1173) : le banquier désigne, dans le parc public de Kallistè (cité de la maison
// fondée), un logement qu'une maison détient, sans lire à qui il est ; le logement que la cité vend encore n'est pas
// proposé. Lectures figées, commande répondue pour la maison de l'essai : rien n'est écrit en base hors sa fondation.
// À 360 px comme à 1 440 px (projets de la configuration), au clavier.
const BORROWER = '01900000-0000-7000-8000-0000011730b1';
const HOME = '01900000-0000-7000-8000-0000011730e7';
const CITY_HOME = '01900000-0000-7000-8000-0000011730e3';

async function freeze(page: Page, views: Record<string, unknown>) {
  for (const [view, json] of Object.entries(views))
    await page.route(new RegExp(`/rest/v1/${view}\\?`), (route) => route.fulfill({ json }));
}

test('le banquier offre un prêt garanti par un logement du parc public, au clavier', async ({
  page,
}) => {
  const id = randomUUID();
  const houseName = `Gages ${[...id.replace(/[^a-f]/g, '')].slice(0, 8).join('')}`;
  await signIn(page, `e2e-${id}@example.test`);
  await foundHouseForm(page, houseName);
  await expect(page.getByRole('heading', { name: `Maison ${houseName}` })).toBeVisible();
  await freeze(page, {
    banks: [],
    my_deposits: [],
    my_balance_sheet: [{ treasury: 12_000, escrow: 0, stock_value: 0, unpriced_stocks: 0 }],
    my_loan_offers: [],
    my_properties: [],
    my_bank: [
      {
        id: '01900000-0000-7000-8000-0000011730a1',
        name: 'Trapeza Oikia',
        deposit_rate_bps: 300,
        loan_rate_bps: 900,
        vault: 12_000,
        required_reserve: 6000,
        deposits: 0,
        depositors: 0,
        loans: 0,
      },
    ],
    bank_rules: [
      {
        charter_fee_oboles: 600,
        min_capital_oboles: 6000,
        reserve_ratio_bps: 2000,
        deposit_rate_min_bps: 100,
        deposit_rate_max_bps: 500,
        loan_rate_min_bps: 400,
        loan_rate_max_bps: 1500,
      },
    ],
    my_bank_loan_offers: [],
    npc_houses: [],
    city_properties: [
      { id: CITY_HOME, city_id: KALLISTE_ID, size_id: 'townhouse', lot: 3, for_sale: true },
      { id: HOME, city_id: KALLISTE_ID, size_id: 'townhouse', lot: 7, for_sale: false },
    ],
  });
  // L'emprunteur cherché par son nom ; les autres lectures des maisons restent celles de la base.
  await page.route(/\/rest\/v1\/houses\?.*name=ilike/, (route) =>
    route.fulfill({ json: [{ id: BORROWER, name: 'Philaïdes' }] }),
  );
  let sent: unknown = null;
  await page.route(/\/api\/commands\/bank\.offerLoan$/, (route) => {
    sent = route.request().postDataJSON();
    return route.fulfill({
      json: { ok: true, data: {} },
      headers: { 'idempotent-replay': 'false' },
    });
  });
  await page.goto('/agora/banques');
  await page.getByRole('button', { name: 'Offrir un prêt' }).press('Enter');
  const sheet = page.getByRole('dialog', { name: 'Offrir un prêt' });
  await sheet.getByLabel('Nom de la maison emprunteuse').fill('Philaïdes');
  await expect(sheet.getByText('Maison trouvée : Philaïdes.')).toBeVisible();
  await sheet.getByRole('button', { name: 'Continuer' }).press('Enter');
  await sheet.getByLabel(/^Principal offert/).fill('600');
  await sheet.getByRole('button', { name: 'Continuer' }).press('Enter');
  await sheet.getByRole('radio', { name: 'Un de ses logements' }).focus();
  await page.keyboard.press('Space');
  await expect(sheet.getByLabel('Cité du logement')).toHaveValue(KALLISTE_ID);
  const home = sheet.getByLabel('Logement', { exact: true });
  // Le logement que la cité vend encore n'est pas proposé : il ne garantit rien.
  await expect(home.locator('option')).toHaveText(['Choisir un logement', /n° 7, Kallistè$/]);
  await home.selectOption(HOME);
  expect(await seriousViolations(page)).toEqual([]);
  await expectNoHorizontalScroll(page);
  await sheet.getByRole('button', { name: 'Continuer' }).press('Enter');
  const guarantee = sheet
    .locator('dt', { hasText: 'Garantie' })
    .locator('xpath=following-sibling::dd[1]');
  await expect(guarantee).toHaveText('Maison de ville n° 7, Kallistè');
  await expect(sheet.getByText(/que ce logement est à lui et libre/)).toBeVisible();
  await sheet.getByRole('button', { name: 'Offrir 100 drachmes' }).press('Enter');
  await expect(
    page.getByRole('status').filter({ hasText: 'Offre de 100 drachmes envoyée à Philaïdes' }),
  ).toBeVisible();
  expect(sent).toMatchObject({
    borrowerHouseId: BORROWER,
    principal: 600,
    collateral: { kind: 'property', propertyId: HOME },
  });
});
