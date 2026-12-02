import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { closeCityDb, setUpCity } from './city-fixtures';
import {
  expectNoHorizontalScroll,
  foundHouseForm,
  KALLISTE_ID,
  seriousViolations,
  signIn,
} from './helpers';

// Contribution à un conflit en cours (#1297). Un conflit vivant dans la base partagée fermerait ou majorerait des
// routes pour les autres scénarios, et la configuration en vigueur ne doit pas décider des règles vues : comme `banks.spec.ts`,
// les lectures du conflit, de ses camps, des règles, des galères et du stock sont donc figées, et la commande répond
// pour la maison de l'essai. Seule la maison est écrite en base : elle y devient citoyenne de Kallistè.
// À 360 px comme à 1 440 px (projets de la configuration).
test.afterAll(closeCityDb);

const CONFLICT = '01900000-0000-7000-8000-0000000c0001';
const OTHER_CITY = '01900000-0000-7000-8000-0000000c0002';
const SHIP = '01900000-0000-7000-8000-0000000c0003';
const RULES = [
  {
    tribute_share_bps: 500,
    honor_gain: 40,
    supplies: [{ goodId: 'wheat', referencePriceOboles: 3 }],
  },
];
const SHIP_RULES = [
  {
    ships: {
      classes: [{ id: 'galley', capacityUnits: 0, speedBps: 10_000, purchaseCostOboles: 600 }],
    },
  },
];

async function freeze(page: Page, views: Record<string, unknown>) {
  for (const [view, json] of Object.entries(views))
    await page.route(new RegExp(`/rest/v1/${view}\\?`), (route) => route.fulfill({ json }));
}

async function openConflicts(page: Page) {
  const id = randomUUID();
  const houseName = `Agora ${[...id.replace(/[^a-f]/g, '')].slice(0, 8).join('')}`;
  await signIn(page, `e2e-${id}@example.test`);
  await foundHouseForm(page, houseName);
  await expect(page.getByRole('heading', { name: `Maison ${houseName}` })).toBeVisible();
  // Citoyenne : seule une maison citoyenne contribue ; la maison est relue au rechargement.
  await setUpCity(houseName, 'citizen');
  await freeze(page, {
    conflicts: [
      {
        id: CONFLICT,
        kind: 'embargo',
        declaring_city_id: OTHER_CITY,
        declaring_league_id: null,
        target_city_id: KALLISTE_ID,
        target_league_id: null,
        effect_bps: 2500,
        start_day: 0,
        end_day: 99_999,
        ended_at: null,
        outcome: null,
      },
    ],
    conflict_sides: [
      { conflict_id: CONFLICT, city_id: OTHER_CITY, side: 'declarer' },
      { conflict_id: CONFLICT, city_id: KALLISTE_ID, side: 'target' },
    ],
    conflict_rules: RULES,
    ship_rules: SHIP_RULES,
    my_ships: [{ id: SHIP, class_id: 'galley', docked_city_id: KALLISTE_ID, laid_up_at: null }],
    my_inventories: [{ city_id: KALLISTE_ID, good_id: 'wheat', quantity: 30, reserved: 5 }],
    my_treasury: [{ balance: 12_000 }],
  });
  await page.reload();
  await page.getByRole('link', { name: 'Cité' }).click();
  const tab = page.getByRole('tab', { name: 'Conflits', exact: true });
  await tab.focus();
  await page.keyboard.press('Enter');
  await expect(tab).toHaveAttribute('aria-selected', 'true');
}

test('contribuer en monnaie, vivres et galère, au clavier : la valeur vue part, la contribution est relue', async ({
  page,
}) => {
  await openConflicts(page);
  const commands: { body: Record<string, unknown>; key: string | undefined }[] = [];
  let given = false;
  await page.route(/\/rest\/v1\/my_conflict_contributions\?/, (route) =>
    route.fulfill({ json: given ? [{ conflict_id: CONFLICT, value_oboles: 750 }] : [] }),
  );
  await page.route(/\/api\/commands\/conflict\.contribute$/, (route) => {
    commands.push({
      body: route.request().postDataJSON() as Record<string, unknown>,
      key: route.request().headers()['idempotency-key'],
    });
    given = true;
    return route.fulfill({
      json: {
        ok: true,
        data: {
          contributionId: '01900000-0000-7000-8000-0000000c0004',
          conflictId: CONFLICT,
          side: 'target',
          oboles: 120,
          supplies: [{ goodId: 'wheat', quantity: 10 }],
          galleyShipIds: [SHIP],
          valueOboles: 750,
        },
      },
      headers: { 'idempotent-replay': 'false' },
    });
  });
  const panel = page.getByRole('tabpanel', { name: 'Conflits' });
  await expect(panel.getByText("Votre maison n'a rien apporté.")).toBeVisible();
  await expect(panel.getByText(/^Le score d'un camp reste secret/)).toBeVisible();
  await expectNoHorizontalScroll(page);

  await panel.getByRole('button', { name: 'Contribuer' }).press('Enter');
  const sheet = page.getByRole('dialog', { name: 'Contribuer au conflit' });
  // Monnaie : borne de la trésorerie ; Entrée dans le champ vaut Continuer.
  await expect(sheet.getByText(/^De 0 à 12\s000 oboles/)).toBeVisible();
  await sheet.getByLabel(/^Oboles à verser/).fill('120');
  await sheet.getByLabel(/^Oboles à verser/).press('Enter');
  // Vivres : le stock libre est de 25 (30 moins 5 réservés).
  const wheat = sheet.getByLabel(/^Blé \(25 en stock libre/);
  await wheat.fill('26');
  await expect(sheet.getByText(/dépasse votre stock libre/)).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'Continuer' })).toBeDisabled();
  await wheat.fill('10');
  await wheat.press('Enter');
  // Galères : celle à quai, à son prix d'achat.
  await sheet.getByRole('checkbox', { name: /Galère d'escorte/ }).check();
  await sheet.getByRole('button', { name: 'Continuer' }).press('Enter');
  // Récapitulatif : 120 + 10 × 3 + 600 = 750 oboles.
  await expect(sheet.getByText('Valeur pour votre camp')).toBeVisible();
  expect(await seriousViolations(page)).toEqual([]);
  await expectNoHorizontalScroll(page);
  await sheet.getByRole('button', { name: /^Verser 125 drachmes$/ }).press('Enter');

  await expect(sheet).toBeHidden();
  const announcement = page
    .getByRole('status')
    .filter({ hasText: 'Contribution versée : 125 drachmes pour votre camp.' });
  await expect(announcement).toBeVisible();
  await expect(announcement).toBeFocused();
  await expect(panel.getByText('Votre maison a apporté 125 drachmes.')).toBeVisible();
  // Aucun score de camp ne paraît pendant le conflit.
  await expect(panel.getByText(/^Scores/)).toHaveCount(0);
  expect(commands).toHaveLength(1);
  expect(commands[0]?.key).toMatch(/^[0-9a-f-]{36}$/);
  expect(commands[0]?.body).toEqual({
    conflictId: CONFLICT,
    oboles: 120,
    supplies: [{ goodId: 'wheat', quantity: 10 }],
    galleyShipIds: [SHIP],
    expectedValueOboles: 750,
  });
  await expectNoHorizontalScroll(page);
});

test('un refus de l’API est dit dans la feuille, qui reste ouverte', async ({ page }) => {
  await openConflicts(page);
  await page.route(/\/api\/commands\/conflict\.contribute$/, (route) =>
    route.fulfill({
      json: { ok: false, error: { code: 'SHIP_ENGAGED', message: 'Engaged.' } },
      headers: { 'idempotent-replay': 'false' },
    }),
  );
  await page
    .getByRole('tabpanel', { name: 'Conflits' })
    .getByRole('button', { name: 'Contribuer' })
    .press('Enter');
  const sheet = page.getByRole('dialog', { name: 'Contribuer au conflit' });
  await sheet.getByRole('button', { name: 'Continuer' }).press('Enter');
  await sheet.getByRole('button', { name: 'Continuer' }).press('Enter');
  await sheet.getByRole('checkbox', { name: /Galère d'escorte/ }).check();
  await sheet.getByRole('button', { name: 'Continuer' }).press('Enter');
  await sheet.getByRole('button', { name: /^Verser 100 drachmes$/ }).press('Enter');
  await expect(sheet.getByRole('alert')).toContainText('engagée dans un conflit en cours');
  await expect(sheet).toBeVisible();
  expect(await seriousViolations(page)).toEqual([]);
  await expectNoHorizontalScroll(page);
});
