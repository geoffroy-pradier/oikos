import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import {
  expectNoHorizontalScroll,
  foundHouseForm,
  KALLISTE_ID,
  seriousViolations,
  signIn,
} from './helpers';

// Marchands de l'agora (#747) : la base de l'essai n'a aucune escale (aucun moteur n'y planifie, même escales ouvertes depuis #765) ni
// IA ouverte ; les lectures sont donc figées et les commandes répondent pour la maison de l'essai. Rien n'est écrit en
// base hors la fondation de la maison. À 360 px comme à 1 440 px (projets de la configuration), au clavier.
const OILS = '01900000-0000-7000-8000-0000000c0001';
const TIN = '01900000-0000-7000-8000-0000000c0002';
const VISIT = '01900000-0000-7000-8000-0000000c0003';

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
  const houseName = `Marchand ${[...id.replace(/[^a-f]/g, '')].slice(0, 8).join('')}`;
  await signIn(page, `e2e-${id}@example.test`);
  await foundHouseForm(page, houseName);
  await expect(page.getByRole('heading', { name: `Maison ${houseName}` })).toBeVisible();
}

const offer = (extra: object) => ({
  visit_id: VISIT,
  model: 'phoenician',
  city_id: KALLISTE_ID,
  ends_at: '2999-01-03T10:00:00+00:00',
  quantity: 100,
  ...extra,
});
const offers = [
  offer({ id: OILS, good_id: 'olive_oil', side: 'buy', price_oboles: 13, remaining: 60 }),
  offer({ id: TIN, good_id: 'tin', side: 'sell', price_oboles: 30, remaining: 0 }),
];
const views = {
  merchant_offers: offers,
  my_inventories: [{ city_id: KALLISTE_ID, good_id: 'olive_oil', quantity: 30, reserved: 5 }],
  my_balance_sheet: [{ treasury: 12_000, escrow: 0, stock_value: 0, unpriced_stocks: 0 }],
  my_merchant_dialogues: [],
  // Usage ouvert d'après la lecture (#1233) : l'API peut encore refuser le message (plafond du mois, quota du jour).
  merchant_negotiation_rules: [{ dialogue_open: true, rounds_per_day: 3 }],
  my_merchant_rounds: [],
};

async function openMerchants(page: Page, frozen: Record<string, unknown> = views) {
  await freeze(page, frozen);
  await page.goto('/agora');
  await page.getByRole('link', { name: 'Marchands' }).press('Enter');
  await expect(page.getByRole('heading', { level: 1, name: 'Marchands' })).toBeVisible();
}

test('escales, vente au prix affiché par étapes avec son total, prix changé dit dans la feuille, au clavier', async ({
  page,
}) => {
  await foundHouse(page);
  await openMerchants(page);
  const oil = page.locator(`[data-offer="${OILS}"]`);
  await expect(oil.getByRole('heading', { name: "Huile d'olive" })).toBeVisible();
  await expect(oil.getByText("2 drachmes 1 obole l'unité")).toBeVisible();
  await expect(oil.getByText('60 sur 100')).toBeVisible();
  // Offre épuisée : dite, sans bouton.
  const tin = page.locator(`[data-offer="${TIN}"]`);
  await expect(tin.getByText('Épuisée')).toBeVisible();
  await expect(tin.getByRole('button')).toHaveCount(0);
  expect(await seriousViolations(page)).toEqual([]);
  await expectNoHorizontalScroll(page);

  await answer(page, 'merchant.trade', {
    ok: false,
    error: { code: 'PRICE_CHANGED', message: 'Price changed.' },
  });
  await oil.getByRole('button', { name: /^Vendre\s:\sHuile d'olive$/ }).press('Enter');
  const sheet = page.getByRole('dialog', { name: 'Vendre au marchand' });
  // Borné par le stock libre (30 - 5 réservés), non par le reste de l'offre (60).
  await expect(sheet.getByText(/^De 1 à 25$/)).toBeVisible();
  await sheet.getByLabel(/^Quantité vendue/).fill('10');
  await sheet.getByRole('button', { name: 'Continuer' }).press('Enter');
  // 10 × 13 oboles : le total est dit avant l'envoi.
  await expect(sheet.getByText('Total reçu', { exact: true })).toBeVisible();
  await expect(sheet.getByText('21 drachmes 4 oboles').first()).toBeVisible();
  expect(await seriousViolations(page)).toEqual([]);
  await sheet.getByRole('button', { name: 'Vendre pour 21 drachmes 4 oboles' }).press('Enter');
  await expect(
    sheet.getByRole('alert').filter({ hasText: 'Le prix affiché a changé' }),
  ).toBeVisible();

  await answer(page, 'merchant.trade', {
    ok: true,
    data: {
      offerId: OILS,
      visitId: VISIT,
      cityId: KALLISTE_ID,
      goodId: 'olive_oil',
      side: 'buy',
      quantity: 10,
      priceOboles: 13,
      oboles: 130,
      remaining: 50,
    },
  });
  await sheet.getByRole('button', { name: 'Vendre pour 21 drachmes 4 oboles' }).press('Enter');
  await expect(
    page.getByRole('status').filter({ hasText: "Marché conclu : 10 Huile d'olive vendus" }),
  ).toBeVisible();
  await expect(sheet).toHaveCount(0);
});

test('négociation : refus avec son prix suivant et les tours restants, dernier tour, IA coupée dite, marché conclu', async ({
  page,
}) => {
  await foundHouse(page);
  await openMerchants(page);
  const oil = page.locator(`[data-offer="${OILS}"]`);
  await oil.getByRole('button', { name: /^Négocier\s:\sHuile d'olive$/ }).press('Enter');
  const sheet = page.getByRole('dialog', { name: 'Négocier avec le marchand' });
  await expect(sheet.getByText("Il vous reste 3 tours aujourd'hui sur cette offre.")).toBeVisible();

  // IA ouverte d'après la lecture, mais plafond ou quota atteint : le message est refusé, l'écran le dit et garde le
  // formulaire.
  await answer(page, 'merchant.submitDialogue', {
    ok: false,
    error: { code: 'AI_UNAVAILABLE', message: 'AI off.' },
  });
  await sheet.getByText('Écrire au marchand', { exact: true }).click();
  await expect(sheet.getByText(/elle ne décide d'aucun prix/)).toBeVisible();
  await sheet.getByLabel('Votre message').fill('Je vous vends 10 jarres à 20 oboles pièce.');
  await sheet.getByRole('button', { name: 'Envoyer le message' }).press('Enter');
  await expect(sheet.getByRole('status').filter({ hasText: "L'IA est coupée" })).toBeVisible();
  await expect(sheet.getByLabel(/^Quantité vendue/)).toBeVisible();

  await answer(page, 'merchant.counterOffer', {
    ok: true,
    data: {
      offerId: OILS,
      visitId: VISIT,
      round: 1,
      quantity: 10,
      priceOboles: 20,
      outcome: 'refused',
      nextPriceOboles: 14,
      roundsLeft: 1,
      trade: null,
    },
  });
  await sheet.getByLabel(/^Quantité vendue/).fill('10');
  await sheet.getByLabel(/^Prix proposé par unité/).fill('20');
  await sheet.getByRole('button', { name: 'Continuer' }).press('Enter');
  // 10 × 20 oboles : le total, et non le prix par unité, avant l'envoi.
  await expect(sheet.getByText('33 drachmes 2 oboles').first()).toBeVisible();
  expect(await seriousViolations(page)).toEqual([]);
  await sheet.getByRole('button', { name: 'Proposer 33 drachmes 2 oboles' }).press('Enter');
  await expect(
    sheet.getByRole('status').filter({ hasText: "Non, c'est trop peu pour moi" }),
  ).toBeVisible();
  await expect(sheet.getByText("Il vous reste 1 tour aujourd'hui sur cette offre.")).toBeVisible();
  await expectNoHorizontalScroll(page);

  await sheet.getByRole('button', { name: 'Nouvelle proposition' }).press('Enter');
  await expect(sheet.getByLabel(/^Prix proposé par unité/)).toHaveValue('14');
  await answer(page, 'merchant.counterOffer', {
    ok: true,
    data: {
      offerId: OILS,
      visitId: VISIT,
      round: 2,
      quantity: 10,
      priceOboles: 14,
      outcome: 'refused',
      nextPriceOboles: null,
      roundsLeft: 0,
      trade: null,
    },
  });
  await sheet.getByRole('button', { name: 'Continuer' }).press('Enter');
  await sheet.getByRole('button', { name: /^Proposer/ }).press('Enter');
  await expect(
    sheet.getByRole('status').filter({ hasText: 'Assez marchandé pour aujourd' }),
  ).toBeVisible();
  await expect(sheet.getByText(/^Plus aucun tour aujourd'hui/)).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'Nouvelle proposition' })).toHaveCount(0);

  // Une autre offre acceptée conclut le marché : la feuille se ferme et l'écran l'annonce.
  await sheet.getByRole('button', { name: 'Fermer', exact: true }).click();
  await answer(page, 'merchant.counterOffer', {
    ok: true,
    data: {
      offerId: OILS,
      visitId: VISIT,
      round: 1,
      quantity: 5,
      priceOboles: 11,
      outcome: 'accepted',
      nextPriceOboles: null,
      roundsLeft: 2,
      trade: {
        offerId: OILS,
        visitId: VISIT,
        cityId: KALLISTE_ID,
        goodId: 'olive_oil',
        side: 'buy',
        quantity: 5,
        priceOboles: 11,
        oboles: 55,
        remaining: 55,
      },
    },
  });
  await oil.getByRole('button', { name: /^Négocier/ }).press('Enter');
  const again = page.getByRole('dialog', { name: 'Négocier avec le marchand' });
  await again.getByLabel(/^Quantité vendue/).fill('5');
  await again.getByLabel(/^Prix proposé par unité/).fill('11');
  await again.getByRole('button', { name: 'Continuer' }).press('Enter');
  await again.getByRole('button', { name: /^Proposer/ }).press('Enter');
  await expect(
    page.getByRole('status').filter({ hasText: 'Marché conclu, et que les dieux nous voient' }),
  ).toBeVisible();
  await expect(again).toHaveCount(0);
});

test('usage IA coupé : pas de champ de dialogue, les tours du jour dès l’ouverture, le formulaire entier', async ({
  page,
}) => {
  await foundHouse(page);
  await openMerchants(page, {
    ...views,
    merchant_negotiation_rules: [{ dialogue_open: false, rounds_per_day: 3 }],
  });
  const oil = page.locator(`[data-offer="${OILS}"]`);
  await oil.getByRole('button', { name: /^Négocier\s:\sHuile d'olive$/ }).press('Enter');
  const sheet = page.getByRole('dialog', { name: 'Négocier avec le marchand' });
  await expect(sheet.getByText("Il vous reste 3 tours aujourd'hui sur cette offre.")).toBeVisible();
  await expect(sheet.getByText('Écrire au marchand', { exact: true })).toHaveCount(0);
  await expect(sheet.getByLabel(/^Quantité vendue/)).toBeVisible();
  await expectNoHorizontalScroll(page);
  expect(await seriousViolations(page)).toEqual([]);
});
