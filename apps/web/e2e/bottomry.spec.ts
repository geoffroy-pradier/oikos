import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import {
  expectNoHorizontalScroll,
  foundHouseForm,
  KALLISTE_ID,
  seriousViolations,
  signIn,
} from './helpers';

// Prêt maritime (#1147) : le banquier offre un prêt garanti par le voyage d'un navire de l'emprunteur à quai au port
// de sa banque (Kallistè, cité de la maison fondée), et l'armateur part avec une offre ouverte, principal, prime et
// échéance vus. Lectures figées, commandes répondues pour la maison de l'essai : rien n'est écrit en base hors sa
// fondation. Règles du transport et cités lues en base. À 360 px comme à 1 440 px, au clavier.
const ELAIA_ID = '01900000-0000-7000-8000-000000000103';
const BORROWER = '01900000-0000-7000-8000-0000011470b1';
const SHIP = '01900000-0000-7000-8000-0000011470e1';
const OFFER = '01900000-0000-7000-8000-0000011470f1';

async function freeze(page: Page, views: Record<string, unknown>) {
  for (const [view, json] of Object.entries(views))
    await page.route(new RegExp(`/rest/v1/${view}\\?`), (route) => route.fulfill({ json }));
}
const answer = (page: Page, command: string, body: object) =>
  page.route(new RegExp(`/api/commands/${command}$`), (route) =>
    route.fulfill({ json: body, headers: { 'idempotent-replay': 'false' } }),
  );

async function foundHouse(page: Page, prefix: string) {
  const id = randomUUID();
  const houseName = `${prefix} ${[...id.replace(/[^a-f]/g, '')].slice(0, 8).join('')}`;
  await signIn(page, `e2e-${id}@example.test`);
  await foundHouseForm(page, houseName);
  await expect(page.getByRole('heading', { name: `Maison ${houseName}` })).toBeVisible();
}

test('le banquier offre un prêt garanti par le voyage d’un navire de son port, au clavier', async ({
  page,
}) => {
  await foundHouse(page, 'Banquiers');
  await freeze(page, {
    banks: [],
    my_deposits: [],
    my_balance_sheet: [{ treasury: 12_000, escrow: 0, stock_value: 0, unpriced_stocks: 0 }],
    my_loan_offers: [],
    my_properties: [],
    my_bank: [
      {
        id: '01900000-0000-7000-8000-0000011470a1',
        name: 'Trapeza Nautike',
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
    bank_borrower_ships: [
      { id: SHIP, house_id: BORROWER, class_id: 'coaster', docked_city_id: KALLISTE_ID },
    ],
  });
  // L'emprunteur cherché par son nom ; les autres lectures des maisons restent celles de la base.
  await page.route(/\/rest\/v1\/houses\?.*name=ilike/, (route) =>
    route.fulfill({ json: [{ id: BORROWER, name: 'Philaïdes' }] }),
  );
  await answer(page, 'bank.offerLoan', { ok: true, data: {} });
  await page.goto('/agora/banques');
  await page.getByRole('button', { name: 'Offrir un prêt' }).press('Enter');
  const sheet = page.getByRole('dialog', { name: 'Offrir un prêt' });
  await sheet.getByLabel('Nom de la maison emprunteuse').fill('Philaïdes');
  await expect(sheet.getByText('Maison trouvée : Philaïdes.')).toBeVisible();
  await sheet.getByRole('button', { name: 'Continuer' }).press('Enter');
  await sheet.getByLabel(/^Principal offert/).fill('600');
  await sheet.getByRole('button', { name: 'Continuer' }).press('Enter');
  await sheet.getByRole('radio', { name: /^Le voyage d'un de ses navires/ }).focus();
  await page.keyboard.press('Space');
  await sheet.getByRole('radio', { name: 'Caboteur à quai à Kallistè' }).focus();
  await page.keyboard.press('Space');
  await sheet.getByLabel('Destination').selectOption(ELAIA_ID);
  await expect(sheet.getByLabel('Destination')).toContainText(/Elaia — [\d,]+ h de mer/);
  expect(await seriousViolations(page)).toEqual([]);
  await expectNoHorizontalScroll(page);
  await sheet.getByRole('button', { name: 'Continuer' }).press('Enter');
  await expect(sheet.getByText('Caboteur à quai à Kallistè, voyage vers Elaia')).toBeVisible();
  await sheet.getByRole('button', { name: 'Offrir 100 drachmes' }).press('Enter');
  await expect(
    page.getByRole('status').filter({ hasText: 'Offre de 100 drachmes envoyée à Philaïdes' }),
  ).toBeVisible();
});

test('l’armateur part avec une offre maritime ouverte, principal, prime et échéance vus', async ({
  page,
}) => {
  await foundHouse(page, 'Armateurs');
  await freeze(page, {
    my_ships: [{ id: SHIP, class_id: 'coaster', docked_city_id: KALLISTE_ID, laid_up_at: null }],
    my_voyages: [],
    my_inventories: [],
    my_graces: [],
    my_loan_offers: [
      {
        id: OFFER,
        bank_name: 'Trapeza Nautike',
        bank_city_id: KALLISTE_ID,
        principal: 600,
        rate_bps: 36_500,
        term_days: 10,
        interest: 60,
        collateral_kind: 'voyage',
        collateral_city_id: KALLISTE_ID,
        collateral_good_id: null,
        collateral_quantity: null,
        collateral_property_id: null,
        collateral_ship_id: SHIP,
        collateral_to_city_id: ELAIA_ID,
        status: 'open',
        created_at: '2999-01-01T00:00:00+00:00',
      },
    ],
  });
  await answer(page, 'voyage.depart', {
    ok: true,
    data: {
      voyageId: '01900000-0000-7000-8000-0000011470d1',
      shipId: SHIP,
      toCityId: ELAIA_ID,
      arrivesAt: '2999-01-01T04:00:00+00:00',
      costOboles: 18,
      bottomryLoan: { principal: 600, outstanding: 660, dueAt: '2999-01-11T03:00:00+00:00' },
    },
  });
  await page.goto(`/carte/navire/${SHIP}`);
  await page.getByRole('button', { name: 'Préparer un départ' }).press('Enter');
  await page
    .getByRole('group', { name: 'Destination' })
    .getByLabel(/^Elaia/)
    .focus();
  await page.keyboard.press('Space');
  await page.getByRole('button', { name: 'Continuer' }).press('Enter');
  await page.getByRole('button', { name: 'Continuer' }).press('Enter');
  await page.getByRole('radio', { name: /^Trapeza Nautike/ }).focus();
  await page.keyboard.press('Space');
  const line = (term: string) =>
    page.locator('dt', { hasText: term }).locator('xpath=following-sibling::dd[1]');
  await expect(line('Principal versé au départ')).toHaveText(/^100\sdrachmes$/);
  await expect(line('Prime (intérêts fixés)')).toHaveText(/^10\sdrachmes$/);
  await expect(line('Échéance')).toHaveText('À la clôture, 10 jours de jeu après le départ');
  expect(await seriousViolations(page)).toEqual([]);
  await expectNoHorizontalScroll(page);
  await page.getByRole('button', { name: /^Partir vers Elaia/ }).press('Enter');
  await expect(page.getByRole('status').filter({ hasText: 'Prêt maritime accepté' })).toContainText(
    /110\sdrachmes à rembourser, échéance le/,
  );
});
