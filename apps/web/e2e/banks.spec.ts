import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import {
  expectNoHorizontalScroll,
  foundHouseForm,
  KALLISTE_ID,
  seriousViolations,
  signIn,
} from './helpers';

// Banques de l'agora (#733) : la base de l'essai n'a ni banque, ni offre, ni règles (la configuration initiale ne
// porte pas de section `banks`) ; les lectures sont donc figées et les commandes répondent pour la maison de l'essai.
// Rien n'est écrit en base hors la fondation de la maison. À 360 px comme à 1 440 px (projets de la configuration).
const BANK = '01900000-0000-7000-8000-0000000b0001';
const OFFER = '01900000-0000-7000-8000-0000000b0002';

async function freeze(page: Page, views: Record<string, unknown>) {
  for (const [view, json] of Object.entries(views))
    await page.route(new RegExp(`/rest/v1/${view}\\?`), (route) => route.fulfill({ json }));
}
const answer = (page: Page, command: string, body: object) =>
  page.route(new RegExp(`/api/commands/${command}$`), (route) =>
    route.fulfill({ json: body, headers: { 'idempotent-replay': 'false' } }),
  );

async function foundHouse(page: Page) {
  const id = randomUUID();
  const houseName = `Banque ${[...id.replace(/[^a-f]/g, '')].slice(0, 8).join('')}`;
  await signIn(page, `e2e-${id}@example.test`);
  await foundHouseForm(page, houseName);
  await expect(page.getByRole('heading', { name: `Maison ${houseName}` })).toBeVisible();
}

const bank = {
  id: BANK,
  city_id: KALLISTE_ID,
  house_id: '01900000-0000-7000-8000-0000000b00ff',
  name: 'Trapeza des Alcméonides',
  deposit_rate_bps: 300,
  loan_rate_bps: 900,
};
const offer = {
  id: OFFER,
  bank_name: 'Trapeza des Alcméonides',
  bank_city_id: KALLISTE_ID,
  principal: 600,
  rate_bps: 800,
  term_days: 10,
  interest: 14,
  collateral_kind: 'stock',
  collateral_city_id: KALLISTE_ID,
  collateral_good_id: 'wheat',
  collateral_quantity: 40,
  collateral_property_id: null,
  collateral_ship_id: null,
  collateral_to_city_id: null,
  status: 'open',
  created_at: '2999-01-01T00:00:00+00:00',
};
const sheet = { treasury: 12_000, escrow: 0, stock_value: 0, unpriced_stocks: 0 };

test('banques par cité, dépôt par étapes, retrait refusé faute de coffre, au clavier', async ({
  page,
}) => {
  await foundHouse(page);
  await freeze(page, {
    banks: [bank],
    my_deposits: [
      {
        id: '01900000-0000-7000-8000-0000000b0003',
        bank_id: BANK,
        balance: 600,
        coverage_bps: 10_000,
      },
    ],
    my_balance_sheet: [sheet],
    my_loan_offers: [],
    my_bank: [],
    bank_rules: [],
    my_bank_loan_offers: [],
  });
  await page.goto('/agora');
  await page.getByRole('link', { name: 'Banques' }).press('Enter');
  await expect(page.getByRole('heading', { level: 1, name: 'Banques' })).toBeVisible();
  const card = page.locator(`[data-bank="${BANK}"]`);
  await expect(card.getByRole('heading', { name: 'Trapeza des Alcméonides' })).toBeVisible();
  await expect(card.getByText(/^3\s%\sl'an$/)).toBeVisible();
  await expect(card.getByText(/^9\s%\sl'an$/)).toBeVisible();
  // Sans règles `bank_rules`, la fondation est dite fermée.
  await expect(page.getByText(/La fondation de banques est fermée/)).toBeVisible();
  expect(await seriousViolations(page)).toEqual([]);
  await expectNoHorizontalScroll(page);

  await answer(page, 'bank.deposit', {
    ok: true,
    data: { bankId: BANK, depositId: BANK, amount: 600, balance: 1200, rateBps: 300 },
  });
  await page.getByRole('button', { name: /^Déposer\s:\sTrapeza/ }).press('Enter');
  const deposit = page.getByRole('dialog', { name: 'Déposer dans une banque' });
  await expect(deposit.getByText(/^De 1 à 12\s000 oboles/)).toBeVisible();
  await deposit.getByLabel(/^Montant déposé/).fill('600');
  await deposit.getByRole('button', { name: 'Continuer' }).press('Enter');
  await deposit.getByRole('button', { name: 'Déposer 100 drachmes' }).press('Enter');
  await expect(
    page.getByRole('status').filter({ hasText: 'Dépôt de 100 drachmes à Trapeza' }),
  ).toBeVisible();

  await answer(page, 'bank.withdraw', {
    ok: false,
    error: { code: 'VAULT_SHORT', message: 'Vault short.' },
  });
  await page.getByRole('button', { name: /^Retirer\s:\sTrapeza/ }).press('Enter');
  const withdraw = page.getByRole('dialog', { name: "Retirer d'une banque" });
  await withdraw.getByRole('button', { name: 'Tout' }).click();
  await withdraw.getByRole('button', { name: 'Continuer' }).press('Enter');
  await withdraw.getByRole('button', { name: /^Retirer 100 drachmes/ }).press('Enter');
  await expect(withdraw.getByRole('alert')).toContainText(
    'Le coffre de cette banque ne couvre pas ce retrait',
  );
  expect(await seriousViolations(page)).toEqual([]);
});

test('offre de prêt reçue acceptée au montant vu, et fondation d’une banque par étapes', async ({
  page,
}) => {
  await foundHouse(page);
  await freeze(page, {
    banks: [],
    my_deposits: [],
    my_balance_sheet: [sheet],
    my_loan_offers: [offer],
    my_bank: [],
    my_properties: [],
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
  });
  await page.goto('/agora/banques');
  await expect(page.getByText("Aucune banque n'est fondée dans ce monde.")).toBeVisible();
  const received = page.locator(`[data-offer="${OFFER}"]`);
  await expect(received.getByText(/40 Blé de votre stock/)).toBeVisible();
  await expectNoHorizontalScroll(page);

  await answer(page, 'loan.acceptOffer', {
    ok: true,
    data: { principal: 600, outstanding: 614, dueAt: '2999-01-11T04:00:00+00:00' },
  });
  await received.getByRole('button', { name: /^Accepter l'offre/ }).press('Enter');
  const accept = page.getByRole('dialog', { name: 'Accepter une offre de prêt' });
  await expect(accept.getByText('À rembourser', { exact: true })).toBeVisible();
  await accept.getByRole('button', { name: 'Emprunter 100 drachmes' }).press('Enter');
  await expect(
    page.getByRole('status').filter({ hasText: 'Prêt accordé : 100 drachmes' }),
  ).toBeVisible();

  await page.getByRole('button', { name: 'Fonder une banque' }).press('Enter');
  const found = page.getByRole('dialog', { name: 'Fonder une banque' });
  await found.getByLabel('Nom de la banque').fill('Trapeza');
  await found.getByRole('button', { name: 'Continuer' }).press('Enter');
  await expect(found.getByText(/^De 6\s000 à 11\s400 oboles/)).toBeVisible();
  await found.getByLabel(/^Capital versé/).fill('6000');
  await found.getByRole('button', { name: 'Continuer' }).press('Enter');
  await expect(found.getByText('Total payé', { exact: true })).toBeVisible();
  await expect(found.getByRole('button', { name: 'Fonder Trapeza' })).toBeVisible();
  expect(await seriousViolations(page)).toEqual([]);
  await expectNoHorizontalScroll(page);
});
