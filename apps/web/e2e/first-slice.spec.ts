import { randomUUID } from 'node:crypto';
import { createConfigLoader } from '@oikos/config';
import { createDb } from '@oikos/db';
import { npcDemand, observedPricesStep, priceCandlesStep, type TickStep } from '@oikos/engine';
import { createRng, marketTax } from '@oikos/sim';
import { expect, test, type Locator, type Page, type Route } from '@playwright/test';
import { sql } from 'kysely';
import {
  acquireSite,
  chooseLanguage,
  expectNoHorizontalScroll,
  fillOrder,
  KALLISTE_ID,
  placeOrder,
  signIn,
  foundHouseForm,
} from './helpers';

/**
 * Message annoncé : les régions vivantes vides, présentes en permanence près de chaque action, ne
 * comptent pas.
 */
const said = (page: Page, kind: 'status' | 'alert') =>
  page.getByRole(kind).filter({ hasText: /\S/ });

// Première tranche verticale (ticket 9) : du champ à la trésorerie, par l'interface seule.
const db = createDb(process.env['DATABASE_URL'] ?? '');
test.afterAll(() => db.destroy());

/** Fait passer `minutes` de temps de jeu sur les sites de la maison (garde de la base levée le temps du test). */
async function elapse(houseName: string, minutes: number) {
  await db.transaction().execute(async (trx) => {
    await sql`alter table game.sites disable trigger sites_guard`.execute(trx);
    await sql`update game.sites set created_at = created_at - ${`${minutes} minutes`}::interval,
      cycle_started_at = cycle_started_at - ${`${minutes} minutes`}::interval
      where house_id = (select id from game.houses where name = ${houseName})`.execute(trx);
    await sql`alter table game.sites enable trigger sites_guard`.execute(trx);
  });
}

async function foundHouse(page: Page) {
  const id = randomUUID();
  const houseName = `Champs ${[...id.replace(/[^a-f]/g, '')].slice(0, 8).join('')}`;
  await signIn(page, `e2e-${id}@example.test`);
  await foundHouseForm(page, houseName);
  await expect(page.getByRole('heading', { name: `Maison ${houseName}` })).toBeVisible();
  return houseName;
}

test('fiche de site et trésorerie : la maison reçoit sa dotation, puis récolte son champ', async ({
  page,
}) => {
  const houseName = await foundHouse(page);

  // Dotation de départ et premier site, lus par les vues du joueur.
  await expect(page.getByText(/^500 drachmes$/)).toBeVisible();
  await expect(page.getByText('Aucun bien en stock')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Champ de blé' })).toBeVisible();
  // La fiche du site est sur l'écran Sites ; la production en cours, sur la vue d'ensemble.
  await page.getByRole('link', { name: 'Sites', exact: true }).click();
  await expect(page.getByText("Plafond d'accumulation : 18 cycles, soit 720 × Blé")).toBeVisible();
  await expectNoHorizontalScroll(page);
  await page.getByRole('link', { name: "Vue d'ensemble" }).click();

  // Trop tôt : rien de prêt, « Récolter » est inactif et dit pourquoi ; rien n'entre en stock (#864).
  const collect = page.getByRole('button', { name: 'Récolter : Champ de blé' });
  await expect(collect).toHaveAttribute('aria-disabled', 'true');
  await expect(collect).toHaveAccessibleDescription('Rien de prêt');
  await expect(page.getByText('Aucun bien en stock')).toBeVisible();

  // Deux cycles de quatre heures plus tard : 80 unités de blé, récoltées au clavier.
  await elapse(houseName, 480);
  await page.reload();
  await collect.focus();
  await page.keyboard.press('Enter');
  await expect(said(page, 'status')).toContainText('Récolte engrangée : 80 × Blé.');
  await expect(page.getByText('Blé : 80')).toBeVisible();
  await expectNoHorizontalScroll(page);

  // Après rechargement, l'état vient toujours de la base ; les textes suivent la langue.
  await page.reload();
  await expect(page.getByText('Blé : 80')).toBeVisible();
  await chooseLanguage(page, 'en');
  await expect(page.getByText('Wheat: 80')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Wheat field' })).toBeVisible();
  await expect(page.getByText(/^500 drachmas$/)).toBeVisible();
});

test('à récolter : calé sur l’heure du serveur, même quand le navigateur retarde de quatre heures', async ({
  page,
}) => {
  // L'horloge du navigateur retarde ; le temps y passe ensuite normalement.
  await page.clock.install({ time: new Date(Date.now() - 4 * 3_600_000) });
  const houseName = await foundHouse(page);
  await page.getByRole('link', { name: 'Sites', exact: true }).click();
  // Huit heures de jeu, soit deux cycles de quatre heures. À l'heure du navigateur, il n'y en aurait
  // qu'un. Une minute de plus : avec une horloge décalée, l'heure du serveur n'est estimée qu'à une
  // seconde environ près (en-tête `Date`) ; la marge couvre cette erreur, hors du bord d'un cycle.
  await elapse(houseName, 481);
  await page.reload();
  await expect(page.getByText('À récolter : 80 × Blé.')).toBeVisible();

  // Onglet resté en arrière-plan : à son retour, l'heure est relue et tout est recompté.
  await elapse(houseName, 240);
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(page.getByText('À récolter : 120 × Blé.')).toBeVisible();
});

test('tout récolter : une action au clavier, une commande par site, le résultat dit ce qui est engrangé', async ({
  page,
}) => {
  const houseName = await foundHouse(page);
  // Rien à récolter : pas de bouton « Tout récolter ».
  await expect(page.getByRole('button', { name: /^Tout récolter/ })).toHaveCount(0);

  await elapse(houseName, 480);
  await page.reload();
  const all = page.getByRole('button', { name: 'Tout récolter : 1 site à récolter' });
  await all.focus();
  await page.keyboard.press('Enter');
  await expect(said(page, 'status')).toContainText('Récolte engrangée sur 1 site : 80 × Blé.');
  await expect(page.getByText('Blé : 80')).toBeVisible();
  // Tout est récolté : le bouton disparaît, le foyer passe au message qui annonce l'issue.
  await expect(all).toHaveCount(0);
  await expect(said(page, 'status').locator('p')).toBeFocused();
  await expectNoHorizontalScroll(page);
});

test('onglet Cité : identité, population de la cité et couverture de ses besoins, au clavier', async ({
  page,
}) => {
  await foundHouse(page);
  const nav = page.getByRole('navigation');
  await nav.getByRole('link', { name: 'Cité' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Cité de Kallistè', level: 1 })).toBeVisible();
  // Identité de la cité (6.1) : Kallistè a les matières premières de la phase 1, sauf la laine (#669) et le sel (#714).
  const identity = page.getByRole('heading', { name: 'Identité de la cité', level: 2 });
  await expect(identity).toBeVisible();
  await expect(page.getByRole('listitem')).toContainText([
    'Protégée par Déméter',
    'Cité portuaire',
    "Terroir : Champ de blé, Oliveraie, Vigne, Coupe de bois, Carrière d'argile et Pêcherie",
    'Premier site : Champ de blé',
  ]);
  await expect(page.getByRole('heading', { name: 'Population', level: 2 })).toBeVisible();
  // Selon l'ordre des tests, un tick de demande a déjà créé la population de Kallistè ou non.
  await expect(
    page.getByText(/habitants? au total|La population de la cité n'est pas encore connue/),
  ).toBeVisible();
  await expectNoHorizontalScroll(page);
});

test('site à l’arrêt : annoncé avec son entretien, « à récolter » borné à l’arrêt, relancé au clavier', async ({
  page,
}) => {
  const houseName = await foundHouse(page);
  await page.getByRole('link', { name: 'Sites', exact: true }).click();
  await expect(page.getByText('Entretien : 5 drachmes par jour', { exact: false })).toBeVisible();
  await expect(page.getByText("À l'arrêt", { exact: false })).toHaveCount(0);

  // Douze heures de champ (trois cycles), dont les six dernières à l'arrêt faute d'entretien payé.
  await elapse(houseName, 720);
  await db.transaction().execute(async (trx) => {
    await sql`alter table game.sites disable trigger sites_guard`.execute(trx);
    await sql`update game.sites set halted_at = now() - interval '6 hours'
      where house_id = (select id from game.houses where name = ${houseName})`.execute(trx);
    await sql`alter table game.sites enable trigger sites_guard`.execute(trx);
  });
  await page.reload();
  await expect(
    page.getByText(/^À l'arrêt depuis le .+\s: entretien impayé\. Ce site ne produit plus\.$/),
  ).toBeVisible();
  // Le tableau de bord le signale aussi parmi les sites à surveiller.
  await expect(
    page
      .getByRole('region', { name: 'À surveiller' })
      .getByText('Champ de blé — arrêté, entretien non payé'),
  ).toBeVisible();
  // Six heures avant l'arrêt : un cycle entier, 40 unités de blé — pas les 120 de trois cycles.
  await expect(page.getByText('À récolter : 40 × Blé.')).toBeVisible();
  await expectNoHorizontalScroll(page);

  // Règles des sites illisibles : l'arrêt reste annoncé, mais aucun bouton n'affiche un prix inventé.
  await page.route('**/rest/v1/site_rules*', (route) =>
    route.fulfill({ status: 500, json: { message: 'boom' } }),
  );
  await page.reload();
  await expect(page.getByText('entretien impayé', { exact: false })).toBeVisible();
  await expect(said(page, 'alert')).toContainText('Impossible de lire vos données');
  await expect(page.getByRole('button', { name: /Relancer/ })).toHaveCount(0);
  // Une relecture qui échoue encore est annoncée de nouveau : le message est un nouvel élément.
  await said(page, 'alert').evaluate((element) => element.setAttribute('data-first', ''));
  const retry = page.getByRole('button', { name: 'Réessayer' });
  await retry.click();
  await expect(page.locator('[data-first]')).toHaveCount(0);
  await expect(said(page, 'alert')).toContainText('Impossible de lire vos données');
  // L'échec ne déplace pas le foyer : il reste sur « Réessayer ».
  await expect(retry).toBeFocused();
  await page.unroute('**/rest/v1/site_rules*');
  // « Réessayer », au clavier, relit les règles sans recharger la page : l'alerte disparaît, le bouton
  // revient, et le foyer va au titre de la carte au lieu de retomber sur la page.
  await retry.focus();
  await page.keyboard.press('Enter');
  await expect(said(page, 'alert')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Relancer/ })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Sites', exact: true })).toBeFocused();

  // Relance au clavier : un jour d'entretien (5 drachmes) et les salaires de quatre travailleurs (une drachme chacun)
  // quittent la trésorerie, le site repart.
  const restart = page.getByRole('button', { name: 'Relancer : Champ de blé, pour 9 drachmes' });
  await expect(restart).toHaveText('Relancer (9 drachmes)');
  await restart.press('Enter');
  // La feuille détaille le prix d'un jour ; la relance part au clavier, au prix vu.
  const sheet = page.getByRole('dialog', { name: 'Relancer : Champ de blé' });
  await expect(sheet.getByText('À payer maintenant').locator('..')).toHaveText(
    'À payer maintenant9 drachmes',
  );
  await sheet.getByRole('button', { name: 'Relancer pour 9 drachmes' }).press('Enter');
  await expect(said(page, 'status')).toContainText(
    "Site relancé : Champ de blé, pour 9 drachmes d'entretien, de salaires et d'hébergement.",
  );
  await expect(page.getByText(/^491 drachmes$/)).toBeVisible();
  await expect(restart).toHaveCount(0);
  // Le bouton a disparu avec l'arrêt : le foyer est sur le message, pas perdu sur la page.
  await expect(said(page, 'status').locator('p')).toBeFocused();
  await expect(page.getByText("À l'arrêt", { exact: false })).toHaveCount(0);
  // Le cycle gelé a repris là où il en était : toujours un cycle à récolter, pas trois.
  await expect(page.getByText('À récolter : 40 × Blé.')).toBeVisible();
  await expectNoHorizontalScroll(page);
  await chooseLanguage(page, 'en');
  await expect(page.getByText('Upkeep: 5 drachmas a day', { exact: false })).toBeVisible();
});

test('production retirée de la configuration : site à l’arrêt sans récolte ni relance, nouvelle production au clavier', async ({
  page,
}) => {
  const houseName = await foundHouse(page);
  await page.getByRole('link', { name: 'Sites', exact: true }).click();
  // Le champ exploite une recette que la configuration ne connaît pas (retirée par le back-office), et
  // il était à l'arrêt : l'API et l'écran lisent la même configuration, sans cette recette.
  await elapse(houseName, 720);
  await db.transaction().execute(async (trx) => {
    await sql`alter table game.sites disable trigger sites_guard`.execute(trx);
    await sql`update game.sites set recipe_id = 'retired_recipe', halted_at = now() - interval '1 hour'
      where house_id = (select id from game.houses where name = ${houseName})`.execute(trx);
    await sql`alter table game.sites enable trigger sites_guard`.execute(trx);
  });
  await page.reload();
  await expect(page.getByText(/^À l'arrêt\s: sa production n'existe plus\./)).toBeVisible();
  await expect(
    page
      .getByRole('region', { name: 'À surveiller' })
      .getByText("retired_recipe — à l'arrêt, production retirée"),
  ).toBeVisible();
  // Aucun bouton qui échouerait : ni récolte, ni « Tout récolter », ni relance ; pas d'entretien.
  await expect(page.getByRole('button', { name: /Récolter|Relancer/ })).toHaveCount(0);
  await expect(page.getByText('entretien impayé', { exact: false })).toHaveCount(0);
  await expect(page.getByText('Entretien :', { exact: false })).toHaveCount(0);
  await expectNoHorizontalScroll(page);

  // Toutes les productions sont proposées, avec leur type ; le site repart sous la nouvelle.
  await page.getByRole('button', { name: 'Changer la production : retired_recipe' }).press('Enter');
  const production = page.getByRole('group', { name: 'Production : retired_recipe' });
  await expect(production.getByRole('radio').first()).toBeChecked();
  await expect(production.locator('label').first()).toHaveText(
    'retired_recipe (production retirée)',
  );
  const next = page.getByRole('button', { name: 'Continuer' });
  await expect(next).toBeDisabled();
  await production.getByRole('radio', { name: 'Champ de blé (Champ)' }).check();
  await next.press('Enter');
  await page.getByRole('button', { name: 'Changer la production', exact: true }).press('Enter');
  await expect(said(page, 'status')).toContainText('Production changée : Champ de blé.');
  await expect(page.getByText("À l'arrêt", { exact: false })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Récolter : Champ de blé' })).toBeVisible();
  await expect(page.getByText("Rien à récolter pour l'instant.")).toBeVisible();
  // Rien n'a été payé : la trésorerie est la dotation de départ.
  await expect(page.getByText(/^500 drachmes$/)).toBeVisible();

  // En anglais, le même état est annoncé pour un autre site sans recette.
  await db.transaction().execute(async (trx) => {
    await sql`alter table game.sites disable trigger sites_guard`.execute(trx);
    await sql`update game.sites set recipe_id = 'retired_recipe'
      where house_id = (select id from game.houses where name = ${houseName})`.execute(trx);
    await sql`alter table game.sites enable trigger sites_guard`.execute(trx);
  });
  await page.reload();
  await chooseLanguage(page, 'en');
  await expect(page.getByText(/^Stopped: its production no longer exists\./)).toBeVisible();
  await expect(page.getByText('retired_recipe — stopped, production withdrawn')).toBeVisible();
  await expect(page.getByRole('button', { name: /Collect/ })).toHaveCount(0);
});

test('arrêt prononcé pendant que la fiche est ouverte : annoncé au retour sur l’onglet, sans recharger', async ({
  page,
}) => {
  const houseName = await foundHouse(page);
  await page.getByRole('link', { name: 'Sites', exact: true }).click();
  // Les sites sont lus (le champ est affiché) avant l'arrêt : c'est une relecture qui le découvre.
  await expect(page.getByRole('button', { name: 'Récolter : Champ de blé' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Relancer/ })).toHaveCount(0);
  // La clôture arrête le site pendant que la page reste ouverte.
  await db.transaction().execute(async (trx) => {
    await sql`alter table game.sites disable trigger sites_guard`.execute(trx);
    await sql`update game.sites set halted_at = now()
      where house_id = (select id from game.houses where name = ${houseName})`.execute(trx);
    await sql`alter table game.sites enable trigger sites_guard`.execute(trx);
  });
  // Retour sur l'onglet : les sites et les règles sont relus, l'arrêt est annoncé et affiché.
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(said(page, 'alert')).toContainText(
    "Arrêté pendant votre visite, faute d'entretien payé à la clôture : Champ de blé.",
  );
  await expect(page.getByText(/^À l'arrêt depuis le .+\s: entretien impayé\./)).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Relancer : Champ de blé, pour 9 drachmes' }),
  ).toBeVisible();
  // Relancé au prix affiché : l'API reçoit ce prix et le prélève.
  await page.getByRole('button', { name: 'Relancer : Champ de blé, pour 9 drachmes' }).click();
  await page.getByRole('button', { name: 'Relancer pour 9 drachmes' }).click();
  await expect(said(page, 'status')).toContainText(
    "Site relancé : Champ de blé, pour 9 drachmes d'entretien, de salaires et d'hébergement.",
  );
  await expectNoHorizontalScroll(page);
});

test('réponse perdue ou lecture en échec : l’écran ne ment pas sur le stock', async ({ page }) => {
  const houseName = await foundHouse(page);
  await elapse(houseName, 240);
  await page.reload();

  // La récolte aboutit côté serveur, mais sa réponse n'arrive jamais : l'erreur est annoncée,
  // et le stock relu montre quand même le blé engrangé.
  await page.route('**/api/commands/site.collect', async (route) => {
    await route.fetch();
    await route.abort();
  });
  await page.getByRole('button', { name: 'Récolter : Champ de blé' }).click();
  await expect(said(page, 'alert')).toContainText('Une erreur est survenue');
  await expect(page.getByText('Blé : 40')).toBeVisible();
  await page.unroute('**/api/commands/site.collect');

  // Une lecture en échec est annoncée ; elle n'est jamais prise pour un entrepôt vide.
  await page.route('**/rest/v1/my_inventories*', (route) =>
    route.fulfill({ status: 500, json: { message: 'boom' } }),
  );
  await page.reload();
  await expect(said(page, 'alert')).toContainText('Impossible de lire vos données');
  await expect(page.getByText('Aucun bien en stock')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Champ de blé' })).toBeVisible();
});

/**
 * Section exclusive sur le marché de Kallistè : les deux tailles d'écran jouent ces tests en même temps
 * dans le même carnet, et l'achat de l'une ne doit pas servir la vente de l'autre. Verrou consultatif
 * de session, tenu sur une connexion réservée.
 */
function alone<T>(section: () => Promise<T>): Promise<T> {
  return db.connection().execute(async (connection) => {
    await sql`select pg_advisory_lock(hashtext('e2e:market'))`.execute(connection);
    try {
      return await section();
    } finally {
      await sql`select pg_advisory_unlock(hashtext('e2e:market'))`.execute(connection);
    }
  });
}
const french = new Intl.NumberFormat('fr-FR');
/**
 * Un montant comme l'écrit l'interface, en drachmes et oboles (6 oboles pour 1 drachme) : « 0 obole »,
 * « 1 drachme 1 obole », « 2 drachmes » (singulier jusqu'à 1, part nulle tue). Calculé ici, à la main,
 * et non par le code testé.
 */
const money = (amount: number) => {
  const [drachmas, obols] = [Math.floor(amount / 6), amount % 6];
  const unit = (count: number, word: string) =>
    `${french.format(count)} ${word}${count < 2 ? '' : 's'}`;
  return [
    ...(drachmas > 0 ? [unit(drachmas, 'drachme')] : []),
    ...(obols > 0 || drachmas === 0 ? [unit(obols, 'obole')] : []),
  ].join(' ');
};

/** Le moteur joue une étape du tick (par défaut la demande des PNJ) sur le monde de test. */
async function npcsBuy(step: TickStep = npcDemand) {
  const { config } = await createConfigLoader(db).at(new Date());
  await db.transaction().execute((trx) =>
    step.run({
      trx,
      worldId: '01900000-0000-7000-8000-000000000001',
      index: 0,
      scheduledAt: new Date(),
      config,
      rng: createRng('e2e'),
      dailyClose: false,
      seasonSwitch: false,
      catchUp: false,
    }),
  );
}

test('du champ à l’agora : produire, vendre, voir son solde augmenter', async ({ page }) => {
  const houseName = await foundHouse(page);
  await elapse(houseName, 480);
  await page.reload();
  await page.getByRole('button', { name: 'Récolter : Champ de blé' }).click();
  await expect(page.getByText('Blé : 80')).toBeVisible();

  // Dépôt d'une vente à l'agora, dans sa feuille, au clavier : une saisie invalide est refusée sans rien
  // envoyer, et la feuille reste sur la quantité et le prix.
  const nav = page.getByRole('navigation', { name: 'Navigation principale' });
  await nav.getByRole('link', { name: 'Agora' }).click();
  await expect(page.getByRole('heading', { name: 'Agora de Kallistè' })).toBeVisible();
  await alone(async () => {
    await fillOrder(page, 'Vendre', 'beaucoup', 2);
    await page.keyboard.press('Enter');
    await expect(said(page, 'alert')).toContainText('ne sont pas valides');
    await page.getByLabel('Quantité', { exact: true }).fill('8e1');
    await page.keyboard.press('Enter');
    await expect(said(page, 'alert')).toContainText('ne sont pas valides');
    await page.getByLabel('Quantité', { exact: true }).fill('81');
    await page.keyboard.press('Enter');
    await expect(said(page, 'alert')).toContainText('Stock libre insuffisant');
    await page.getByLabel('Quantité', { exact: true }).fill('80');
    await page.keyboard.press('Enter');
    await placeOrder(page);
    await expect(said(page, 'status')).toContainText('Vente déposée : 80 × Blé à 2 oboles.');
    await expect(page.getByText('80 sur 80 à 2 oboles')).toBeVisible();
    // Le carnet public montre ce niveau de prix : colonne du prix, puis quantité offerte.
    await expect(page.getByRole('row', { name: /^2 \d+$/ })).toBeVisible();
    await expectNoHorizontalScroll(page);

    // Le blé en vente est réservé ; la trésorerie n'a pas encore bougé.
    await nav.getByRole('link', { name: 'Maison' }).click();
    await expect(page.getByText('Blé : 80 (dont 80 en vente)')).toBeVisible();
    await expect(page.getByText(/^500 drachmes$/)).toBeVisible();

    // Les PNJ achètent au tick, des ventes les moins chères aux plus chères : la vente finit servie, et
    // la maison touche le net de chaque échange (la taxe de marché s'arrondit échange par échange).
    await expect(async () => {
      await npcsBuy();
      await page.reload();
      await expect(page.getByText('Blé : 0')).toBeVisible({ timeout: 2000 });
    }).toPass({ timeout: 20_000 });
    const { config } = await createConfigLoader(db).at(new Date());
    const sales = await sql<{ gross: string }>`
      select t.price * t.quantity as gross from game.trades t join game.orders o on o.id = t.sell_order_id
      where o.house_id = (select id from game.houses where name = ${houseName})`.execute(db);
    const net = sales.rows.reduce(
      (sum, sale) => sum + marketTax(Number(sale.gross), config.marketTax).net,
      0,
    );
    expect(sales.rows.reduce((sum, sale) => sum + Number(sale.gross), 0)).toBe(160);
    await expect(page.getByText(`${money(3000 + net)}`, { exact: true })).toBeVisible();

    // Le tick résume les échanges en chandeliers : l'agora montre le dernier prix du blé, le graphique
    // décrit, et les mêmes valeurs dans un tableau ouvert au clavier.
    await npcsBuy(priceCandlesStep);
    await npcsBuy(observedPricesStep);
    const candle = (
      await sql<{ open: string; high: string; low: string; close: string; volume: string }>`
        select open, high, low, close, volume from game.price_candles
        where city_id = ${KALLISTE_ID} and good_id = 'wheat'
          and period_seconds = ${config.priceHistory.candleMinutes * 60}
        order by period_start desc limit 1`.execute(db)
    ).rows[0];
    if (!candle) throw new Error('aucun chandelier du blé après le tick');
    await nav.getByRole('link', { name: 'Agora' }).click();
    await expect(
      page.getByText(`Dernier prix, en oboles : ${french.format(Number(candle.close))} (`),
    ).toBeVisible();
    await expect(page.getByText(/Variation sur 24 h\s: /)).toBeVisible();
    // Prix moyen observé, calculé à l'instant par le tick : annoncé « sur 24 h », avec son volume.
    const average = await sql<{
      price: string;
      volume: string;
    }>`select price, volume from game.observed_prices
      where city_id = ${KALLISTE_ID} and good_id = 'wheat'`.execute(db);
    const [price, volume] = [average.rows[0]?.price, average.rows[0]?.volume].map((value) =>
      french.format(Number(value)),
    );
    await expect(
      page.getByText(`Prix moyen sur 24 h, en oboles : ${price} (volume échangé : ${volume}).`),
    ).toBeVisible();
    // Le même prix, calculé il y a plus d'une fenêtre : annoncé comme un prix passé, avec sa date.
    await sql`update game.observed_prices set observed_at = observed_at - interval '25 hours'
      where city_id = ${KALLISTE_ID} and good_id = 'wheat'`.execute(db);
    await page.reload();
    await expect(
      page.getByText(
        /^Dernier prix moyen calculé, au .+, en oboles\s: .+ \(volume échangé en 24 h\s: .+\)\.$/,
      ),
    ).toBeVisible();
    await expect(page.getByText(/Prix moyen sur 24 h/)).toHaveCount(0);
    // Description exacte de l'image, accord du nombre compris ; seules les dates, mises en forme par le
    // navigateur, sont laissées libres.
    const shown = await sql<{ count: string; low: string; high: string }>`
      select count(*), min(low) as low, max(high) as high from (select low, high from game.price_candles
        where city_id = ${KALLISTE_ID} and good_id = 'wheat' and period_seconds = ${config.priceHistory.candleMinutes * 60}
        order by period_start desc limit 48) recent`.execute(db);
    const [count, low, high] = [shown.rows[0]?.count, shown.rows[0]?.low, shown.rows[0]?.high].map(
      Number,
    );
    const periods = count === 1 ? '1 période' : `${count} périodes`;
    await expect(page.getByRole('img', { name: /^Chandeliers/ })).toHaveAccessibleName(
      new RegExp(
        `^Chandeliers\\s: Blé, ${periods}, du .+ au .+, prix en oboles de ${french.format(low ?? 0)} à ${french.format(high ?? 0)}\\. Le tableau des prix donne les mêmes valeurs\\.$`,
      ),
    );
    const table = page.getByText('Tableau des prix par période');
    await expect(page.getByRole('columnheader', { name: 'Clôture' })).toBeHidden();
    await table.focus();
    await page.keyboard.press('Enter');
    const values = [candle.open, candle.high, candle.low, candle.close, candle.volume];
    await expect(
      page
        .getByRole('row')
        .filter({ has: page.getByRole('rowheader') })
        .first(),
    ).toContainText(values.map((value) => french.format(Number(value))).join(''));
    await expectNoHorizontalScroll(page);
    await nav.getByRole('link', { name: 'Maison' }).click();
  });
  await expect(page.getByText('Blé : 0')).toBeVisible();
  await nav.getByRole('link', { name: 'Agora' }).click();
  await expect(page.getByRole('heading', { name: 'Mes ordres en attente' })).toBeVisible();
  await expect(page.getByText(/sur 80 à 2 oboles/)).toHaveCount(0);
});

test('achat à l’agora, et nouvel essai après une réponse perdue : un seul ordre', async ({
  page,
  browser,
  baseURL,
  viewport,
}) => {
  const seller = await foundHouse(page);
  await elapse(seller, 240);
  await page.reload();
  await page.getByRole('button', { name: 'Récolter : Champ de blé' }).click();
  await expect(page.getByText('Blé : 40')).toBeVisible();
  const nav = page.getByRole('navigation', { name: 'Navigation principale' });
  await nav.getByRole('link', { name: 'Agora' }).click();
  // Au-dessus du prix de réserve des PNJ (18 oboles) : seul un joueur achètera cette vente. Assez bas
  // pour que l'acheteur puisse ensuite retenir le prix d'un second achat de trente unités.
  const price = 19 + Math.floor(Math.random() * 30);
  let paid = 0;
  const { config } = await createConfigLoader(db).at(new Date());
  const netOf = (gross: number) => marketTax(gross, config.marketTax).net;

  await alone(async () => {
    // La vente est déposée, mais la réponse se perd : le joueur réessaie la même saisie.
    await fillOrder(page, 'Vendre', 30, price);
    // Avant de déposer la vente, le formulaire annonce ce qu'elle rapportera, taxe de marché déduite.
    const [gross, net] = [30 * price, netOf(30 * price)];
    expect(net).toBeLessThan(gross);
    // La description accessible ramène les espaces insécables des nombres à des espaces simples.
    const plain = (text: string) => text.replace(/\s/g, ' ');
    const expected = new RegExp(
      `^Net attendu\\s: ${plain(money(net))} \\(${plain(money(gross))} moins ${plain(money(gross - net))} de taxe de marché\\)`,
    );
    // Lue en arrivant sur chacun des deux champs et sur le bouton, sans être annoncée à chaque frappe ;
    // le bouton de dépôt est au récapitulatif, l'étape suivante.
    const fields = [
      page.getByLabel('Prix limite par unité (oboles)'),
      page.getByLabel('Quantité', { exact: true }),
    ];
    for (const control of fields) await expect(control).toHaveAccessibleDescription(expected);
    await page.keyboard.press('Enter');
    await expect(page.getByRole('button', { name: "Déposer l'ordre" })).toHaveAccessibleDescription(
      expected,
    );
    await expect(page.locator('#expected-net')).not.toHaveAttribute('aria-live');
    await expectNoHorizontalScroll(page);
    await page.route('**/api/commands/market.placeOrder', async (route) => {
      await route.fetch();
      await route.abort();
    });
    await placeOrder(page);
    await expect(said(page, 'alert')).toContainText('Une erreur est survenue');
    await page.unroute('**/api/commands/market.placeOrder');
    // Le refus est dit dans la feuille, près du bouton, qui garde le foyer : Entrée renvoie l'ordre.
    await page.keyboard.press('Enter');
    await expect(said(page, 'status')).toContainText(`Vente déposée : 30 × Blé à ${money(price)}.`);
    // Un seul ordre : la même clé d'idempotence a rejoué le premier dépôt.
    await expect(page.getByText(`30 sur 30 à ${money(price)}`)).toHaveCount(1);
    await expect(page.getByRole('row', { name: `${price} 30` })).toBeVisible();

    // Une autre maison achète toute la vente, au prix du vendeur même avec une limite plus haute.
    const context = await browser.newContext({ baseURL: baseURL ?? '', viewport });
    const other = await context.newPage();
    await foundHouse(other);
    const otherNav = other.getByRole('navigation', { name: 'Navigation principale' });
    await otherNav.getByRole('link', { name: 'Agora' }).click();
    await fillOrder(other, 'Acheter', 30, price + 1);
    await other.keyboard.press('Enter');
    await placeOrder(other);
    await expect(said(other, 'status')).toContainText(
      `Achat conclu : 30 × Blé pour ${money(30 * price)}.`,
    );
    await expect(other.getByRole('row', { name: `${price} 30` })).toHaveCount(0);
    // Plus rien à ce prix : un second achat attend dans le carnet, son prix retenu hors de la trésorerie.
    await fillOrder(other, 'Acheter', 30, price + 1);
    await other.keyboard.press('Enter');
    await placeOrder(other);
    const bid = price + 1;
    await expect(said(other, 'status')).toContainText(
      `Achat en attente : 30 × Blé à ${money(bid)}. Le séquestre retient ${money(30 * bid)}`,
    );
    await expect(
      other.getByText(`Blé : 30 sur 30 à ${money(bid)} (séquestre : ${money(30 * bid)})`),
    ).toBeVisible();
    // Le carnet public montre l'achat de l'autre côté ; le vendeur le voit, sans savoir de qui il vient.
    await page.reload();
    const bids = page.getByRole('table', { name: /^Achats en attente/ });
    await expect(bids.getByRole('row', { name: `${bid} 30` })).toBeVisible();
    await expectNoHorizontalScroll(page);
    // Le vendeur y répond par une vente moins chère : elle s'exécute aussitôt, au prix de l'achat.
    await fillOrder(page, 'Vendre', 4, price);
    await page.keyboard.press('Enter');
    await placeOrder(page);
    await expect(said(page, 'status')).toContainText(
      `Vente conclue : 4 × Blé pour ${money(netOf(4 * bid))}.`,
    );
    await expect(bids.getByRole('row', { name: `${bid} 26` })).toBeVisible();
    // L'acheteur a reçu le blé sans repayer ; ce qui attend encore reste retenu, puis lui est rendu.
    await otherNav.getByRole('link', { name: 'Maison' }).click();
    await expect(other.getByText('Blé : 34')).toBeVisible();
    await expect(other.getByText(/Ordres ouverts à l'agora\s: 1 achat, /)).toBeVisible();
    await expect(
      other.getByText(`${money(3000 - 30 * price - 30 * bid)}`, { exact: true }),
    ).toBeVisible();
    await expect(
      other.getByText(`plus ${money(26 * bid)} au séquestre pour vos achats en attente`),
    ).toBeVisible();
    await otherNav.getByRole('link', { name: 'Agora' }).click();
    await other.getByRole('button', { name: /^Annuler l'achat de 26 × Blé/ }).click();
    await expect(said(other, 'status')).toContainText(
      `Achat annulé : 26 × Blé ; votre trésorerie récupère ${money(26 * bid)}.`,
    );
    await expect(other.getByText('Aucun ordre en attente.')).toBeVisible();

    // Le vendeur propose ses six derniers blés à un prix dont l'acheteur ne peut payer que trois unités :
    // l'achat s'exécute pour cette part et le dit ; le reste, impossible à retenir, est annulé.
    const left = 3000 - 30 * price - 4 * bid;
    const dear = Math.floor(left / 3);
    await fillOrder(page, 'Vendre', 6, dear);
    await page.keyboard.press('Enter');
    await placeOrder(page);
    await expect(said(page, 'status')).toContainText(`Vente déposée : 6 × Blé à ${money(dear)}.`);
    await fillOrder(other, 'Acheter', 6, dear);
    // Un achat ne paie pas la taxe : rien n'est annoncé.
    await expect(other.getByLabel('Quantité', { exact: true })).toHaveAccessibleDescription('');
    await other.keyboard.press('Enter');
    await placeOrder(other);
    await expect(said(other, 'status')).toContainText(
      `Achat partiel : 3 × Blé sur 6 pour ${money(3 * dear)}. Votre trésorerie ne permettait ni d'en payer davantage ni de retenir le prix du reste.`,
    );
    await otherNav.getByRole('link', { name: 'Maison' }).click();
    await expect(other.getByText(`${money(left - 3 * dear)}`, { exact: true })).toBeVisible();
    await expect(other.getByText('Blé : 37')).toBeVisible();
    await context.close();
    // Trois échanges, taxés un par un : le vendeur touche le net de chacun.
    paid = netOf(30 * price) + netOf(4 * bid) + netOf(3 * dear);
    // Le vendeur retire ce qui reste : rien ne traîne dans le carnet pour les autres tests.
    await page.reload();
    await page.getByRole('button', { name: /^Annuler la vente de 3 × Blé/ }).click();
    await expect(said(page, 'status')).toContainText(
      'Vente annulée : 3 × Blé en stock libre de nouveau.',
    );
  });

  // Le vendeur est payé, son blé est parti, sa vente a quitté la liste.
  await nav.getByRole('link', { name: 'Maison' }).click();
  await page.reload();
  await expect(page.getByText(`${money(3000 + paid)}`, { exact: true })).toBeVisible();
  await expect(page.getByText('Blé : 3', { exact: true })).toBeVisible();
  await nav.getByRole('link', { name: 'Agora' }).click();
  await expect(page.getByRole('heading', { name: 'Mes ordres en attente' })).toBeVisible();
  await expect(page.getByText(/sur 30 à/)).toHaveCount(0);
});

test('agora : choisir un bien, déposer une vente puis l’annuler au clavier', async ({ page }) => {
  // Interception posée dès le début et commandée par un drapeau : la poser juste avant l'envoi a
  // laissé passer, de loin en loin, la vraie réponse (la vente était déposée au lieu d'être « perdue »).
  let loseReply = false;
  let lost = 0;
  await page.route('**/api/commands/market.placeOrder', async (route) => {
    if (!loseReply) return route.continue();
    lost += 1;
    await route.fetch();
    await route.abort();
  });
  const houseName = await foundHouse(page);
  await elapse(houseName, 480);
  await page.reload();
  await page.getByRole('button', { name: 'Récolter : Champ de blé' }).click();
  await expect(page.getByText('Blé : 80')).toBeVisible();
  const nav = page.getByRole('navigation', { name: 'Navigation principale' });
  await nav.getByRole('link', { name: 'Agora' }).click();

  // Les cinquante-quatre biens sont proposés (#708 à #711) ; le carnet et le formulaire suivent le bien choisi.
  const good = page.getByLabel('Bien');
  await expect(good.getByRole('option')).toHaveCount(54);
  await good.selectOption({ label: 'Olives' });
  await expect(page.getByRole('heading', { name: "Carnet d'ordres : Olives" })).toBeVisible();
  await fillOrder(page, 'Vendre', 30, 900);
  // Le stock libre est relu à l'ouverture de la feuille : tant qu'il manque, la feuille ne juge pas et laisse
  // l'API refuser au dépôt. Entrée n'est donc pressée qu'une fois la borne affichée dans la feuille elle-même
  // (la carte de la page porte le même texte dès son chargement : elle ne prouve rien). Le texte français
  // met une espace insécable avant les deux-points : `\s` la couvre, une espace simple ne la trouve pas.
  await expect(
    page.getByRole('dialog').getByText(/^Stock libre à .+\s: 0 × Olives\./),
  ).toBeVisible();
  await page.keyboard.press('Enter');
  // La maison n'a pas d'olives : la vente est refusée, rien n'est déposé.
  await expect(said(page, 'alert')).toContainText('Stock libre insuffisant');
  await page.keyboard.press('Escape');

  // Une vente de blé, à un prix que les PNJ n'atteignent pas : elle attend dans le carnet.
  await good.selectOption({ label: 'Blé' });
  await expect(page.getByRole('heading', { name: 'Blé', exact: true })).toBeVisible();
  await fillOrder(page, 'Vendre', 30, 900);
  await page.keyboard.press('Enter');
  await placeOrder(page);
  await expect(said(page, 'status')).toContainText('Vente déposée : 30 × Blé à 150 drachmes.');
  await expect(page.getByText('Blé : 30 sur 30 à 150 drachmes')).toBeVisible();
  // Une réponse tardive du carnet du blé ne s'affiche pas sous le titre d'un autre bien.
  await page.route('**/rest/v1/order_book*', async (route) => {
    if (route.request().url().includes('good_id=eq.wheat'))
      await new Promise((resolve) => setTimeout(resolve, 700));
    await route.continue();
  });
  await good.selectOption({ label: 'Olives' });
  await good.selectOption({ label: 'Blé' });
  await good.selectOption({ label: 'Olives' });
  await page.waitForTimeout(1200);
  await expect(page.getByRole('heading', { name: "Carnet d'ordres : Olives" })).toBeVisible();
  await expect(page.getByRole('row', { name: /^900 \d+$/ })).toHaveCount(0);
  await page.unroute('**/rest/v1/order_book*');
  // La liste de mes ventes, elle, ne dépend pas du bien affiché.
  await expect(page.getByText('Blé : 30 sur 30 à 150 drachmes')).toBeVisible();
  await good.selectOption({ label: 'Blé' });
  await expect(page.getByRole('row', { name: /^900 \d+$/ })).toBeVisible();
  await expectNoHorizontalScroll(page);
  // Police très agrandie : le tableau du carnet défile dans sa carte, pas la page. (260 % :
  // marge prise sur les 200 % visés, la largeur des lettres variant d'une machine à l'autre.)
  await page.evaluate(() => (document.documentElement.style.fontSize = '260%'));
  await expectNoHorizontalScroll(page);
  await page.evaluate(() => (document.documentElement.style.fontSize = ''));

  // Un second dépôt dont la réponse se perd, puis une annulation, puis le même dépôt renvoyé :
  // l'annulation ne fait pas oublier la clé du dépôt, un seul ordre existe.
  await fillOrder(page, 'Vendre', 10, 901);
  await page.keyboard.press('Enter');
  loseReply = true;
  await placeOrder(page);
  await expect(said(page, 'alert')).toContainText('Une erreur est survenue');
  expect(lost).toBe(1);
  loseReply = false;

  // Annulation au clavier, la feuille refermée : le stock réservé redevient disponible.
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Annuler la vente de 30 × Blé à 150 drachmes' }).focus();
  await page.keyboard.press('Enter');
  await expect(said(page, 'status')).toContainText(
    'Vente annulée : 30 × Blé en stock libre de nouveau.',
  );
  await expect(page.getByText('Blé : 30 sur 30 à 150 drachmes')).toHaveCount(0);

  // Rouverte, la feuille a gardé la saisie : le même dépôt repart, sous la même clé.
  await page.getByRole('button', { name: 'Vendre', exact: true }).click();
  await expect(page.getByLabel('Quantité', { exact: true })).toHaveValue('10');
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: "Déposer l'ordre" }).click();
  await expect(said(page, 'status')).toContainText(
    'Vente déposée : 10 × Blé à 150 drachmes 1 obole.',
  );
  await expect(page.getByText('Blé : 10 sur 10 à 150 drachmes 1 obole')).toHaveCount(1);
  await page
    .getByRole('button', { name: 'Annuler la vente de 10 × Blé à 150 drachmes 1 obole' })
    .click();
  await expect(said(page, 'status')).toContainText(
    'Vente annulée : 10 × Blé en stock libre de nouveau.',
  );
  await expect(page.getByRole('button', { name: /^Annuler la vente/ })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Mes ordres en attente' })).toBeVisible();
  await nav.getByRole('link', { name: 'Maison' }).click();
  await expect(page.getByText('Blé : 80', { exact: true })).toBeVisible();
});

test('sites : acquisition au clavier, changement de production, limite du siège', async ({
  page,
}) => {
  await foundHouse(page);
  await page.getByRole('link', { name: 'Sites', exact: true }).click();
  await expect(page.getByText('1 sur 4')).toBeVisible();

  // Une oliveraie, choisie et payée au clavier, dans sa feuille : la trésorerie baisse du prix annoncé.
  await page.getByRole('button', { name: 'Acquérir un site' }).press('Enter');
  const sheet = page.getByRole('dialog', { name: 'Acquérir un site' });
  const offer = sheet.getByRole('group', { name: 'Site à acquérir' });
  // Le pâturage à moutons n'est plus du terroir de Kallistè (#669) : il n'est pas proposé, l'oliveraie l'est.
  await expect(offer.locator('input[value="grow_olives"]')).toHaveCount(1);
  await expect(offer.locator('input[value="shear_wool"]')).toHaveCount(0);
  // La région vivante de l'acquisition est là, vide, avant toute annonce : le message y paraît ensuite.
  const region = page.getByRole('group', { name: 'Acquérir un site' }).getByRole('status');
  await expect(region).toHaveCount(1);
  await expect(region).toBeEmpty();
  await offer.getByRole('radio', { name: /^Oliveraie Verger 150 drachmes$/ }).check();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  // Le récapitulatif dit le prix et la trésorerie qui restera ; la confirmation, au clavier, le prix vu.
  await expect(sheet.getByText("Trésorerie après l'achat").locator('..')).toHaveText(
    "Trésorerie après l'achat350 drachmes",
  );
  await sheet.getByRole('button', { name: 'Acquérir pour 150 drachmes' }).press('Enter');
  await expect(sheet).toHaveCount(0);
  await expect(region).toContainText('Site acquis : Oliveraie, pour 150 drachmes.');
  await expect(page.getByText(/^350 drachmes$/)).toBeVisible();
  await expect(page.getByText('2 sur 4')).toBeVisible();
  await expect(page.getByText('Type : Verger')).toBeVisible();
  await expectNoHorizontalScroll(page);

  // Un champ n'a qu'une production : seul le verger propose d'en changer, dans une feuille, au clavier.
  await expect(
    page.getByRole('button', { name: 'Changer la production : Champ de blé' }),
  ).toHaveCount(0);
  await page.getByRole('button', { name: 'Changer la production : Oliveraie' }).press('Enter');
  const productionSheet = page.getByRole('dialog', { name: 'Production : Oliveraie' });
  // Sur la production actuelle, rien à continuer.
  const next = productionSheet.getByRole('button', { name: 'Continuer' });
  await expect(next).toBeDisabled();
  await productionSheet.getByRole('radio', { name: 'Vigne' }).check();
  await next.press('Enter');
  await productionSheet.getByRole('button', { name: 'Changer la production' }).press('Enter');
  await expect(said(page, 'status')).toContainText('Production changée : Vigne.');
  await expect(page.getByRole('heading', { name: 'Vigne' })).toBeVisible();
  // La feuille refermée, le foyer revient au bouton qui l'a ouverte, renommé avec le site.
  await expect(page.getByRole('button', { name: 'Changer la production : Vigne' })).toBeFocused();
  await expect(page.getByRole('heading', { name: 'Oliveraie' })).toHaveCount(0);

  // Deux champs de plus : la limite du siège est atteinte, l'acquisition n'est plus proposée.
  await acquireSite(page, /^Champ de blé/);
  await expect(page.getByText(/^250 drachmes$/)).toBeVisible();
  // La dernière au clavier : le bouton disparaît à la limite, le foyer va au message.
  await acquireSite(page, /^Champ de blé/);
  await expect(page.getByText(/^150 drachmes$/)).toBeVisible();
  await expect(page.getByText('4 sur 4')).toBeVisible();
  await expect(page.getByText('Votre maison exploite déjà autant de sites')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Acquérir un site' })).toHaveCount(0);
  // Le message paraît dans la région du formulaire, et le foyer est sur lui.
  await expect(region).toContainText('Site acquis : Champ de blé');
  await expect(region.locator('p')).toBeFocused();
  await expectNoHorizontalScroll(page);

  // Après rechargement, tout vient de la base ; les textes suivent la langue.
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Champ de blé' })).toHaveCount(3);
  await chooseLanguage(page, 'en');
  await expect(page.getByText('4 of 4')).toBeVisible();
  await expect(page.getByText('Type: Orchard')).toBeVisible();
});

test('acquisition sans réponse : rejouée tant que son issue est inconnue, jamais payée deux fois', async ({
  page,
}) => {
  await foundHouse(page);
  await page.getByRole('link', { name: 'Sites', exact: true }).click();

  // La commande n'atteint pas le serveur : rien n'est acquis, l'issue reste inconnue pour l'écran.
  const keys: string[] = [];
  const keyOf = (route: Route) => keys.push(route.request().headers()['idempotency-key'] ?? '');
  await page.route('**/api/commands/site.acquire', async (route) => {
    keyOf(route);
    await route.abort();
  });
  await acquireSite(page);
  await expect(said(page, 'alert')).toContainText('Une erreur est survenue');
  await expect(page.getByText('1 sur 4')).toBeVisible();

  // Onglet quitté puis rouvert, la clé est gardée ; l'essai suivant la renvoie. Le serveur achète, mais
  // `lost` réponses n'arrivent jamais : un site de plus est relu, la même clé repart d'elle-même.
  await page.unroute('**/api/commands/site.acquire');
  let lost = 1;
  await page.route('**/api/commands/site.acquire', async (route) => {
    keyOf(route);
    if (lost-- <= 0) return route.continue();
    await route.fetch();
    await route.abort();
  });
  const nav = page.getByRole('navigation');
  await nav.getByRole('link', { name: 'Agora' }).click();
  await nav.getByRole('link', { name: 'Maison' }).click();
  await page.getByRole('link', { name: 'Sites', exact: true }).click();
  // Les sites sont relus avant le clic : l'intention porte leur nombre.
  await expect(page.getByText('1 sur 4')).toBeVisible();
  await acquireSite(page);
  // Le rejeu dit l'issue : acquis une fois, payé une fois.
  await expect(said(page, 'status')).toContainText('Ce site était déjà acquis : Champ de blé');
  await expect(page.getByText('2 sur 4')).toBeVisible();
  await expect(page.getByText(/^400 drachmes$/)).toBeVisible();

  // Le rejeu reste lui aussi sans réponse : l'écran dit qu'un site de plus est là, et qu'un nouvel
  // essai serait un nouvel achat, au lieu d'inviter à réessayer.
  lost = 2;
  await acquireSite(page);
  await expect(said(page, 'alert')).toContainText('un nouvel essai serait un nouvel achat');
  await expect(page.getByText('3 sur 4')).toBeVisible();
  await expect(page.getByText(/^300 drachmes$/)).toBeVisible();

  // Prévenu, le joueur veut encore un champ de blé : nouvel achat, clé neuve. Une double activation n'envoie
  // qu'une commande, et le prix payé s'affiche dans la fenêtre.
  await page.unroute('**/api/commands/site.acquire');
  let sent = 0;
  await page.route('**/api/commands/site.acquire', async (route) => {
    sent += 1;
    keyOf(route);
    await new Promise((resolve) => setTimeout(resolve, 300));
    await route.continue();
  });
  // Double activation de la confirmation : la feuille se referme à la première, la seconde ne relance rien.
  await page.getByRole('button', { name: 'Acquérir un site' }).click();
  await page.getByRole('button', { name: 'Continuer' }).click();
  await page.getByRole('button', { name: /^Acquérir pour / }).focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await expect(said(page, 'status')).toContainText(
    'Site acquis : Champ de blé, pour 100 drachmes.',
  );
  await expect(said(page, 'status')).toBeInViewport();
  await expect(page.getByText('4 sur 4')).toBeVisible();
  await expect(page.getByText(/^200 drachmes$/)).toBeVisible();
  expect(sent).toBe(1);
  // Trois achats : la clé du premier est partie trois fois, celle du deuxième deux, la dernière une.
  expect(keys.map((key) => keys.indexOf(key))).toEqual([0, 0, 0, 3, 3, 5]);
});

test('acquisition abandonnée : avertie au retour sur l’onglet et à la réouverture, rappelée jusqu’à vérification', async ({
  page,
}) => {
  await foundHouse(page);
  await page.getByRole('link', { name: 'Sites', exact: true }).click();
  await expect(page.getByText('1 sur 4')).toBeVisible();
  const nav = page.getByRole('navigation');
  const reopen = async () => {
    await nav.getByRole('link', { name: 'Agora' }).click();
    await nav.getByRole('link', { name: 'Maison' }).click();
    await page.getByRole('link', { name: 'Sites', exact: true }).click();
  };
  const warning = page.getByText(/un nouvel essai serait un nouvel achat/);
  // Le serveur achète, la réponse se perd, et les sites ne se relisent plus : l'écran ne voit rien.
  await page.route('**/api/commands/site.acquire', async (route) => {
    await route.fetch();
    await route.abort();
  });
  const mySites = '**/rest/v1/my_sites*';
  const cut = () =>
    page.route(mySites, (route) => route.fulfill({ status: 500, json: { message: 'coupé' } }));
  await cut();
  await acquireSite(page);
  await expect(said(page, 'alert').filter({ hasText: 'Une erreur est survenue' })).toBeVisible();
  await expect(warning).toHaveCount(0);

  // Retour sur l'onglet, lectures rétablies : un site de plus, l'écran prévient.
  await page.unroute(mySites);
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(page.getByText('2 sur 4')).toBeVisible();
  await expect(warning).toBeVisible();
  // Changement d'écran : l'avertissement est rappelé, jusqu'à ce que le joueur dise avoir vérifié.
  await reopen();
  await expect(page.getByText('2 sur 4')).toBeVisible();
  await expect(warning).toBeVisible();
  await expectNoHorizontalScroll(page);
  await page.getByRole('button', { name: "J'ai vérifié la liste" }).focus();
  await page.keyboard.press('Enter');
  await expect(warning).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Sites', exact: true })).toBeFocused();
  await reopen();
  await expect(page.getByText('2 sur 4')).toBeVisible();
  await expect(warning).toHaveCount(0);

  // Même perte, écran quitté lectures coupées, rouvert lectures rétablies : l'écran prévient.
  await cut();
  await acquireSite(page);
  await expect(said(page, 'alert').filter({ hasText: 'Une erreur est survenue' })).toBeVisible();
  await nav.getByRole('link', { name: 'Agora' }).click();
  await page.unroute(mySites);
  await nav.getByRole('link', { name: 'Maison' }).click();
  await page.getByRole('link', { name: 'Sites', exact: true }).click();
  await expect(page.getByText('3 sur 4')).toBeVisible();
  await expect(warning).toBeVisible();
  // Deux achats, payés une fois chacun.
  await expect(page.getByText(/^300 drachmes$/)).toBeVisible();
});

test('plusieurs sites : noms distincts, résultat affiché près de l’action, choix gardé après un refus', async ({
  page,
}) => {
  const houseName = await foundHouse(page);
  await page.getByRole('link', { name: 'Sites', exact: true }).click();
  for (const count of ['2 sur 4', '3 sur 4']) {
    await acquireSite(page, /^Oliveraie/);
    await expect(page.getByText(count)).toBeVisible();
  }
  const headings = page.getByRole('listitem').getByRole('heading', { level: 3 });
  await expect(headings).toHaveText(['Champ de blé', 'Oliveraie 1', 'Oliveraie 2']);

  // Un cycle d'olives s'est écoulé : changer de production exige de récolter d'abord. Au clavier.
  await elapse(houseName, 360);
  const change = page.getByRole('button', { name: 'Changer la production : Oliveraie 1' });
  const sheet = page.getByRole('dialog', { name: 'Production : Oliveraie 1' });
  await change.press('Enter');
  await sheet.getByRole('radio', { name: 'Vigne' }).check();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await sheet.getByRole('button', { name: 'Changer la production' }).press('Enter');
  const refusal = said(page, 'alert');
  await expect(refusal).toContainText('Récoltez ce site avant de changer sa production.');
  await expect(refusal).toBeInViewport();
  // Le bouton qui a ouvert la feuille reprend le foyer, et le choix est gardé pour le prochain essai.
  await expect(change).toBeFocused();
  await change.press('Enter');
  await expect(sheet.getByRole('radio', { name: 'Vigne' })).toBeChecked();
  await page.keyboard.press('Escape');

  // Récolte du premier site, page en haut : le résultat paraît sous ce site, dans la fenêtre.
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.getByRole('button', { name: 'Récolter : Champ de blé' }).click();
  await expect(said(page, 'status')).toContainText('Récolte engrangée : 40 × Blé.');
  await expect(said(page, 'status')).toBeInViewport();
  // Une récolte ne réordonne pas les sites.
  await expect(headings).toHaveText(['Champ de blé', 'Oliveraie 1', 'Oliveraie 2']);

  await page.getByRole('button', { name: 'Récolter : Oliveraie 1' }).click();
  await expect(said(page, 'status')).toContainText('Récolte engrangée');
  await change.click();
  await sheet.getByRole('button', { name: 'Continuer' }).click();
  await sheet.getByRole('button', { name: 'Changer la production' }).click();
  await expect(said(page, 'status')).toContainText('Production changée : Vigne.');
  await expect(headings).toHaveText(['Champ de blé', 'Vigne', 'Oliveraie']);
  await expectNoHorizontalScroll(page);
});

test('atelier : intrants requis, stock libre, production récoltable, puis pénurie', async ({
  page,
}) => {
  const houseName = await foundHouse(page);
  await elapse(houseName, 480);
  await page.reload();
  await page.getByRole('button', { name: 'Récolter : Champ de blé' }).click();
  await expect(page.getByText('Blé : 80')).toBeVisible();

  // Un moulin : sa fiche dit ce qu'il consomme et ce que la maison a de libre.
  await page.getByRole('link', { name: 'Sites', exact: true }).click();
  await acquireSite(page, /^Moulin Atelier/);
  await expect(said(page, 'status')).toContainText('Site acquis : Moulin');
  const mill = page
    .getByRole('listitem')
    .filter({ has: page.getByRole('heading', { name: 'Moulin' }) });
  await expect(mill.getByText('Intrants par cycle :')).toBeVisible();
  await expect(mill.getByText('10 × Blé (stock libre : 80)')).toBeVisible();
  await expect(mill.getByText("Rien à récolter pour l'instant.")).toBeVisible();
  await expectNoHorizontalScroll(page);

  // Deux heures plus tard : deux moutures récoltables, annoncées avant la récolte puis engrangées.
  await elapse(houseName, 120);
  await page.reload();
  await expect(mill.getByText('À récolter : 16 × Farine.')).toBeVisible();
  await page.getByRole('button', { name: 'Récolter : Moulin' }).click();
  await expect(said(page, 'status')).toContainText('Récolte engrangée : 16 × Farine.');
  await page.getByRole('link', { name: "Vue d'ensemble" }).click();
  await expect(page.getByText('Blé : 60', { exact: true })).toBeVisible();
  await expect(page.getByText('Farine : 16', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Sites', exact: true }).click();
  await expect(mill.getByText('10 × Blé (stock libre : 60)')).toBeVisible();

  // Une vente en attente réserve 55 blés : il n'en reste que 5 de libres, pas de quoi moudre.
  const nav = page.getByRole('navigation', { name: 'Navigation principale' });
  await nav.getByRole('link', { name: 'Agora' }).click();
  await fillOrder(page, 'Vendre', 55, 900);
  await page.getByRole('button', { name: 'Continuer' }).click();
  await page.getByRole('button', { name: "Déposer l'ordre" }).click();
  await expect(said(page, 'status')).toContainText('Vente déposée : 55 × Blé');
  await elapse(houseName, 60);
  await nav.getByRole('link', { name: 'Maison' }).click();
  await page.getByRole('link', { name: 'Sites', exact: true }).click();
  await expect(mill.getByText('10 × Blé (stock libre : 5)')).toBeVisible();
  await expect(
    mill.getByText("Rien à récolter pour l'instant. 1 cycle attend des intrants."),
  ).toBeVisible();
  // La vente annulée, le blé redevient libre : le cycle en attente est récoltable.
  await nav.getByRole('link', { name: 'Agora' }).click();
  await page.getByRole('button', { name: 'Annuler la vente de 55 × Blé à 150 drachmes' }).click();
  await expect(said(page, 'status')).toContainText('Vente annulée');
  await nav.getByRole('link', { name: 'Maison' }).click();
  await page.getByRole('link', { name: 'Sites', exact: true }).click();
  await expect(mill.getByText('À récolter : 8 × Farine.')).toBeVisible();

  // Neuf heures de plus (dix cycles dus), du blé pour six moutures : quatre attendent, l'écran le dit.
  await elapse(houseName, 540);
  await page.reload();
  await expect(
    mill.getByText('À récolter : 48 × Farine. 4 cycles attendent des intrants.'),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Récolter : Moulin' }).click();
  await expect(said(page, 'status')).toContainText('Récolte engrangée : 48 × Farine.');
  await expect(
    mill.getByText("Rien à récolter pour l'instant. 4 cycles attendent des intrants."),
  ).toBeVisible();
  await expect(mill.getByText('10 × Blé (stock libre : 0)')).toBeVisible();
  // Rien à récolter d'après l'écran : « Récolter » est inactif, décrit par ce qui manque (#864).
  const millCollect = page.getByRole('button', { name: 'Récolter : Moulin' });
  await expect(millCollect).toHaveAttribute('aria-disabled', 'true');
  await expect(millCollect).toHaveAccessibleDescription(
    "Rien à récolter pour l'instant. 4 cycles attendent des intrants.",
  );
  await expectNoHorizontalScroll(page);

  await chooseLanguage(page, 'en');
  await expect(page.getByText('Inputs per cycle:')).toBeVisible();
  await expect(page.getByText('4 cycles are waiting for inputs.')).toBeVisible();
});

test('comptes : bilan, stocks valorisés et compte de résultat en drachmes et oboles, triés et réessayés au clavier', async ({
  page,
}) => {
  const houseName = await foundHouse(page);
  await elapse(houseName, 240);
  await page.reload();
  await page.getByRole('button', { name: 'Récolter : Champ de blé' }).click();
  await expect(page.getByText('Blé : 40')).toBeVisible();

  // Bilan illisible à l'arrivée : l'échec est annoncé, jamais pris pour un bilan nul.
  await page.route('**/rest/v1/my_balance_sheet*', (route) =>
    route.fulfill({ status: 500, json: { message: 'boom' } }),
  );
  await page.getByRole('link', { name: 'Comptes', exact: true }).focus();
  await page.keyboard.press('Enter');
  const title = page.getByRole('heading', { name: `Comptes de la maison ${houseName}` });
  await expect(title).toBeFocused();
  // Un écran de l'onglet Maison : l'onglet reste marqué actif, et lui seul.
  const nav = page.getByRole('navigation', { name: 'Navigation principale' });
  await expect(nav.getByRole('link', { name: 'Maison' })).toHaveAttribute('aria-current', 'page');
  await expect(nav.locator('[aria-current="page"]')).toHaveCount(1);
  await expect(said(page, 'alert')).toContainText('Impossible de lire vos données');
  await expect(page.getByRole('heading', { name: 'Bilan' })).toHaveCount(0);
  await page.unroute('**/rest/v1/my_balance_sheet*');
  await page.getByRole('button', { name: 'Réessayer' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Bilan' })).toBeVisible();
  // « Réessayer » a disparu avec l'échec : le foyer est revenu au titre, pas perdu sur la page.
  await expect(title).toBeFocused();

  // Réponse sans aucune ligne : annoncée comme un échec à réessayer, jamais affichée comme un bilan nul.
  const balanceSheet = '**/rest/v1/my_balance_sheet*';
  await page.route(balanceSheet, (route) => route.fulfill({ status: 200, json: [] }));
  await page.reload();
  await expect(said(page, 'alert')).toContainText('Impossible de lire vos données');
  await expect(page.getByRole('button', { name: 'Réessayer' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Bilan' })).toHaveCount(0);
  await page.unroute(balanceSheet);
  // Nouvelle lecture, lente : le foyer que le joueur pose ailleurs en l'attendant ne lui est pas repris.
  await page.route(balanceSheet, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 500));
    await route.continue();
  });
  await page.getByRole('button', { name: 'Réessayer' }).click();
  // Le choix de la langue est passé dans la feuille des Réglages : le foyer va à leur bouton.
  const settings = page.getByRole('button', { name: 'Réglages' });
  await settings.focus();
  await expect(page.getByRole('heading', { name: 'Bilan' })).toBeVisible();
  await expect(settings).toBeFocused();
  await page.unroute(balanceSheet);

  // Chaque valeur est cherchée dans sa carte, nommée par son titre : aucun libellé d'une autre n'y répond.
  const region = (name: string) => page.getByRole('region', { name, exact: true });
  // Le bilan en cartes : la valeur est le premier paragraphe de la carte qui porte le libellé.
  const line = (label: string, sheet = 'Bilan') =>
    region(sheet)
      .getByRole('listitem')
      .filter({ has: page.getByText(label, { exact: true }) })
      .locator('p')
      .first();
  await alone(async () => {
    // Prix moyen observé du blé à Kallistè, fixé à 7 oboles le temps de lire l'écran, puis remis comme
    // il était (la ligne d'avant, ou aucune) : sans échange, le tick garderait ces 7 oboles. Rien d'autre
    // n'écrit ce prix hors de ce verrou, et les tests de l'agora le recalculent avant de s'en servir.
    const wheat = sql`city_id = ${KALLISTE_ID} and good_id = 'wheat'`;
    const before = await sql<{
      price: string;
      volume: string;
      window_seconds: number;
      observed_at: string;
    }>`select price, volume, window_seconds, observed_at::text as observed_at
      from game.observed_prices where ${wheat}`.execute(db);
    await sql`insert into game.observed_prices
        (world_id, city_id, good_id, price, volume, window_seconds, observed_at)
      select world_id, id, 'wheat', 7, 1, 86400, now() from game.cities where id = ${KALLISTE_ID}
      on conflict (city_id, good_id) do update
        set price = excluded.price, observed_at = excluded.observed_at`.execute(db);
    try {
      await page.reload();
      // 3 000 oboles de dotation ; 40 blés à 7 oboles, soit 280 oboles ; 3 280 en tout.
      await expect(line('Trésorerie')).toHaveText('500 drachmes');
      await expect(line('Séquestre (retenu pour vos achats en attente)')).toHaveText('0 obole');
      await expect(line('Stocks, au prix moyen observé')).toHaveText('46 drachmes 4 oboles');
      await expect(line('Total')).toHaveText('546 drachmes 4 oboles');
      await expect(page.getByText(/sans prix observé/)).toHaveCount(0);
      // Stocks valorisés : une fiche à 360 px, une ligne de tableau sur ordinateur, mêmes valeurs.
      const wide = (page.viewportSize()?.width ?? 0) >= 1024;
      const card = region('Stocks valorisés');
      // Le nom du bien est pris tel quel : ni sous-chaîne d'un autre nom, ni motif d'expression.
      const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const stock = (good: string, stocks = card) =>
        wide
          ? stocks.getByRole('row', { name: new RegExp(`^${literal(good)}`) })
          : stocks.getByRole('listitem').filter({ has: page.getByText(good, { exact: true }) });
      await expect(stock('Blé')).toContainText(
        /40.*1 drachme 1 obole \(calculé le .+\).*46 drachmes 4 oboles/,
      );
      await expectNoHorizontalScroll(page);

      // Un stock sans prix observé, ajouté en tête de la réponse lue (dans ce monde partagé, aucun bien
      // n'est sûr de rester sans prix) : dit tel, et rangé après les stocks valorisés.
      await page.route('**/rest/v1/my_valued_stocks*', async (route) => {
        const response = await route.fetch();
        const rows = (await response.json()) as Record<string, unknown>[];
        const clay = {
          ...rows[0],
          good_id: 'clay',
          unit_price: null,
          value: null,
          priced_at: null,
        };
        await route.fulfill({ response, json: [clay, ...rows] });
      });
      await page.reload();
      // Le bien nomme la ligne du tableau, et ouvre la fiche sur téléphone.
      const goods = wide ? card.getByRole('rowheader') : card.locator('li > p');
      await expect(goods).toHaveText(['Blé', 'Argile']);
      await expect(stock('Argile')).toContainText(/Aucun prix observé.*Non valorisé/);
      // L'annonce du tri n'existe qu'avec le tableau, et reste muette tant que le tri n'a pas changé.
      await expect(card.getByRole('status')).toHaveCount(wide ? 1 : 0);
      if (wide) {
        await expect(card.getByRole('status')).toBeEmpty();
        // Tri au clavier par un en-tête : la colonne triée l'annonce, les lignes suivent.
        const header = (name: string) => card.getByRole('columnheader', { name });
        await expect(header('Valeur')).toHaveAttribute('aria-sort', 'descending');
        await header('Bien').getByRole('button').focus();
        await page.keyboard.press('Enter');
        await expect(header('Bien')).toHaveAttribute('aria-sort', 'ascending');
        await expect(header('Valeur')).not.toHaveAttribute('aria-sort', /./);
        await expect(goods).toHaveText(['Argile', 'Blé']);
        await expect(card.getByRole('status')).toHaveText('Trié par Bien, ordre croissant');
      }

      // Compte de résultat : rien à l'exploitation (5e montant) ; la dotation de départ (7e) fait toute
      // la variation de la monnaie (10e), à la date de sa journée de jeu : une date, pas un rang.
      const periodOf = (income: Locator) =>
        wide ? income.getByRole('rowheader') : income.locator('li > p');
      const income = region('Compte de résultat');
      const amounts = income.locator(wide ? 'td' : 'dd');
      const aDay = /^\d{1,2}\S* \S+ \d{4}$/;
      await expect(periodOf(income)).toHaveText(aDay);
      await expect(amounts).toHaveCount(11);
      await expect(amounts.nth(4)).toHaveText('0 obole');
      await expect(amounts.nth(6)).toHaveText('500 drachmes');
      // Lecture par saison en échec, puis retour à « Journée » au clavier : l'échec est annoncé puis
      // effacé, et le foyer ne quitte pas la liste.
      const bySeason = '**/rest/v1/my_income_statement_by_season*';
      await page.route(bySeason, (route) => route.fulfill({ status: 500, json: {} }));
      const grouping = income.getByLabel('Regrouper par');
      await grouping.selectOption('season');
      await expect(said(page, 'alert')).toContainText('Impossible de lire vos données');
      await grouping.focus();
      await page.keyboard.press('ArrowUp');
      await expect(periodOf(income)).toHaveText(aDay);
      await expect(said(page, 'alert')).toHaveCount(0);
      await expect(grouping).toBeFocused();
      await page.unroute(bySeason);
      // Par saison : une plage de dates. Davantage de périodes : toujours les dernières, jamais tout.
      await grouping.selectOption('season');
      await expect(periodOf(income)).toHaveText(/^\d.*–.*\d{4}$/);
      await expect(amounts.nth(9)).toHaveText('500 drachmes');
      const bounded = page.waitForRequest((request) =>
        ['my_income_statement_by_season', 'order=season.desc', 'limit=30'].every((part) =>
          request.url().includes(part),
        ),
      );
      await income.getByLabel('Périodes affichées').selectOption('30');
      await bounded;
      if (wide) {
        const column = (name: string) => income.getByRole('columnheader', { name });
        await expect(column('Saison')).toHaveAttribute('aria-sort', 'descending');
        await column('Ventes').getByRole('button').focus();
        await page.keyboard.press('Enter');
        await expect(column('Ventes')).toHaveAttribute('aria-sort', 'descending');
        await expect(income.getByRole('status')).toHaveText(
          'Trié par Ventes et loyers reçus, ordre décroissant',
        );
      }
      await expectNoHorizontalScroll(page);
      await chooseLanguage(page, 'en');
      await expect(stock('Wheat', region('Valued stocks'))).toContainText('46 drachmas 4 obols');
      await expect(line('Treasury', 'Balance sheet')).toHaveText('500 drachmas');
      await expect(line('Total', 'Balance sheet')).toHaveText('546 drachmas 4 obols');
      const incomeEn = region('Income statement');
      await expect(periodOf(incomeEn)).toHaveText(/^[A-Z][a-z]+ \d.*\d{4}$/);
      await expect(incomeEn.locator(wide ? 'td' : 'dd').nth(6)).toHaveText('500 drachmas');
    } finally {
      const previous = before.rows[0];
      await (
        previous
          ? sql`update game.observed_prices set price = ${previous.price}, volume = ${previous.volume},
              window_seconds = ${previous.window_seconds},
              observed_at = ${previous.observed_at}::timestamptz where ${wheat}`
          : sql`delete from game.observed_prices where ${wheat}`
      ).execute(db);
    }
  });
});

test('à surveiller : plafond atteint et atelier à court d’intrants ; « Tout récolter » nomme un échec', async ({
  page,
}) => {
  const houseName = await foundHouse(page);
  // Trois jours : le champ a atteint son plafond (18 cycles de 4 h).
  await page.getByRole('link', { name: 'Sites', exact: true }).click();
  await elapse(houseName, 18 * 240);
  await page.reload();
  const watch = page.getByRole('region', { name: 'À surveiller' });
  await expect(watch.getByRole('listitem')).toHaveText([
    'Champ de blé — plafond de production atteint',
  ]);
  // Un moulin, acquis ensuite, sans blé libre : une heure plus tard, son premier cycle attend.
  await acquireSite(page, /^Moulin Atelier/);
  await expect(said(page, 'status')).toContainText('Site acquis : Moulin');
  await db.transaction().execute(async (trx) => {
    await sql`alter table game.sites disable trigger sites_guard`.execute(trx);
    await sql`update game.sites set created_at = created_at - interval '60 minutes',
      cycle_started_at = cycle_started_at - interval '60 minutes'
      where recipe_id = 'mill_flour'
        and house_id = (select id from game.houses where name = ${houseName})`.execute(trx);
    await sql`alter table game.sites enable trigger sites_guard`.execute(trx);
  });
  await page.reload();
  await expect(watch.getByRole('listitem')).toHaveText([
    'Champ de blé — plafond de production atteint',
    "Moulin — à court d'intrants",
  ]);
  await expectNoHorizontalScroll(page);

  // Le champ récolté, le moulin a du blé : plus rien à surveiller.
  await page.getByRole('button', { name: 'Récolter : Champ de blé' }).click();
  await expect(said(page, 'status')).toContainText('Récolte engrangée : 720 × Blé.');
  await expect(watch).toHaveCount(0);

  // Quatre heures plus tard, deux sites à récolter. Le moulin est refusé par l'API : le résultat
  // dit ce qui a été engrangé, puis nomme le site en échec et la raison.
  await elapse(houseName, 240);
  await page.reload();
  const mill = await sql<{ id: string }>`
    select s.id from game.sites s join game.houses h on h.id = s.house_id
    where h.name = ${houseName} and s.recipe_id = 'mill_flour'`.execute(db);
  const millId = mill.rows[0]?.id;
  expect(millId).toBeDefined();
  await page.route('**/api/commands/site.collect', (route) =>
    (route.request().postDataJSON() as { siteId?: string }).siteId === millId
      ? route.fulfill({
          status: 409,
          json: { ok: false, error: { code: 'MISSING_INPUTS', message: 'Missing inputs.' } },
        })
      : route.continue(),
  );
  const all = page.getByRole('button', { name: 'Tout récolter : 2 sites à récolter' });
  await all.focus();
  await page.keyboard.press('Enter');
  await expect(said(page, 'status')).toHaveText(
    'Récolte engrangée sur 1 site : 40 × Blé. Échec pour Moulin. Il manque des intrants en stock libre pour faire tourner cet atelier.',
  );
  await expect(said(page, 'status')).toBeInViewport();
  await page.unroute('**/api/commands/site.collect');
  // Seul le moulin reste à récolter.
  await expect(
    page.getByRole('button', { name: 'Tout récolter : 1 site à récolter' }),
  ).toBeVisible();
  await expectNoHorizontalScroll(page);
});
