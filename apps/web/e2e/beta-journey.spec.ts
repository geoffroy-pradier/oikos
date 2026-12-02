import { randomUUID } from 'node:crypto';
import { createConfigLoader, INITIAL_CONFIG, type GameConfig } from '@oikos/config';
import { createDb } from '@oikos/db';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { sql } from 'kysely';
import {
  AGROTERA_ID,
  arrive,
  cancelOpenOrders,
  command,
  fund,
  give,
  houseId,
  naturalize,
  PHROURION_ID,
  pushOrderExecuted,
  setUpBetaTowns,
  setUpConflict,
  setUpHubris,
  setUpLiturgy,
  setUpMerchant,
  TARGET_NAME,
} from './beta-fixtures';
import { closeCityDb, inTransaction, setUpGamesResult, WORLD_ID } from './city-fixtures';
import {
  citySection,
  expectNoHorizontalScroll,
  fillOrder,
  foundHouseForm,
  placeOrderEn,
  signIn,
} from './helpers';

// Parcours de la bêta (#766), critère de sortie de la phase 3, point 1 : plusieurs joueurs dans un monde de douze cités,
// à 360 px, l'interface en anglais, IA coupée (configuration initiale calibrée) et aucun appel journalisé. Le joueur
// emprunte au Trésor du temple et rembourse, dépose dans la banque d'un autre, en obtient un prêt gagé, part en mer avec
// un prêt maritime, accomplit sa liturgie, vote l'ostracisme et l'entrée de sa cité dans une ligue, puis vit un conflit, l'Hybris, le marchand, les Jeux, la
// boutique et une notification. Chaque étape est aussi couverte en détail par
// le test de son écran ; celui-ci les enchaîne, le banquier agissant par l'API de jeu quand l'écran du joueur ne le
// montre pas. Les écritures se font dans Agrotera, Phrourion et Chalkeia, où aucune autre suite ne joue (voir `beta-fixtures.ts`).
test.use({ locale: 'en-US' });
const db = createDb(process.env['DATABASE_URL'] ?? '');
test.afterAll(() => Promise.all([db.destroy(), closeCityDb()]));
const suffix = () => [...randomUUID().replace(/[^a-f]/g, '')].slice(0, 8).join('');
/** Message annoncé : les régions vivantes vides ne comptent pas ; `text` désigne la région attendue (mode strict). */
const said = (page: Page, kind: 'status' | 'alert', text: string | RegExp = /\S/) =>
  page.getByRole(kind).filter({ hasText: text });
/**
 * Atteint l'élément au clavier : Tab jusqu'à ce qu'il ait le focus, sans clic (au plus `limit` pressions), puis l'appelant
 * l'active par Entrée. Rien n'est dit de l'ordre des tabulations, seulement que l'élément s'atteint.
 */
async function tabTo(page: Page, target: Locator, limit = 150) {
  const focused = () => target.first().evaluate((node) => node === document.activeElement);
  for (let presses = 0; presses < limit && !(await focused()); presses++)
    await page.keyboard.press('Tab');
  await expect(target.first()).toBeFocused();
}
const navOf = (page: Page) => page.getByRole('navigation', { name: 'Main navigation' });

/** Fonde une maison par le formulaire anglais, dans la cité donnée. */
async function foundHouse(page: Page, prefix: string, cityId: string) {
  const name = `${prefix} ${suffix()}`;
  await signIn(page, `e2e-${randomUUID()}@example.test`);
  await foundHouseForm(page, name, page.locator(`input[value="${cityId}"]`), 'en');
  await expect(page.getByRole('heading', { name: `House ${name}` })).toBeVisible();
  return name;
}

test('parcours de la bêta : plusieurs joueurs, douze cités, IA coupée, en anglais', async ({
  page,
  browser,
  baseURL,
  viewport,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile-360', 'parcours joué à 360 px');
  test.setTimeout(300_000);
  const { config } = await createConfigLoader(db).at(new Date());
  // IA coupée : chaque usage est désactivé par la configuration initiale (08), et le journal des appels reste vide.
  const usages = Object.values(config.ai.usages);
  expect(usages.length).toBeGreaterThan(0);
  expect(usages.map((usage) => usage.enabled)).toEqual(usages.map(() => false));
  // La configuration en vigueur reprend les sections clés de la configuration initiale calibrée (la version publiée
  // à l'amorçage) : on la compare, au lieu de seulement la lire. `starting`, que l'essai d'Olympe enregistre sans
  // l'activer, n'en fait pas partie.
  const initial = INITIAL_CONFIG as GameConfig;
  for (const section of [
    'clock',
    'ai',
    'templeTreasury',
    'banks',
    'liturgies',
    'hubris',
    'leagues',
    'conflicts',
    'merchants',
    'games',
    'shop',
    'cities',
  ] as const)
    expect(config[section], `section ${section}`).toMatchObject(
      initial[section] as Record<string, unknown>,
    );
  const startedAt = new Date();
  // Douze cités : celles de la configuration initiale et celles du monde de test, les mêmes.
  const { rows: cities } = await sql<{ slug: string }>`select slug from game.cities
    where world_id = ${WORLD_ID} order by slug`.execute(db);
  expect(cities).toHaveLength(12);
  expect(cities.map((city) => city.slug)).toEqual(config.cities.map((city) => city.id).sort());

  // Joueur : maison d'Agrotera. Banquier : maison de Phrourion, sur un second appareil.
  await setUpBetaTowns();
  const player = await foundHouse(page, 'Armateurs', AGROTERA_ID);
  const context = await browser.newContext({
    baseURL: baseURL ?? '',
    viewport,
    locale: 'en-US',
    serviceWorkers: 'block',
  });
  const other = await context.newPage();
  const banker = await foundHouse(other, 'Banquiers', PHROURION_ID);
  await fund(player, 9000);
  await fund(banker, 17_000);
  const nav = navOf(page);
  const playerId = await houseId(player);
  // Citoyen d'Agrotera, comme à la clôture qui promeut un métèque : liturgie, ostracisme et assemblée en dépendent.
  await inTransaction((trx) => naturalize(trx, playerId));
  const bankName = `Trapeza ${suffix()}`;

  await test.step('Le joueur emprunte au Trésor du temple, puis rembourse', async () => {
    await page.goto('/finances');
    await expect(page.getByRole('heading', { level: 1, name: 'Finances' })).toBeVisible();
    await expect(page.getByText('No debt at the moment.')).toBeVisible();
    await page.getByRole('button', { name: 'Borrow', exact: true }).press('Enter');
    const sheet = page.getByRole('dialog', { name: 'Borrow from the Temple Treasury' });
    await sheet.getByLabel(/^Amount borrowed/).fill('600');
    await sheet.getByRole('button', { name: 'Continue' }).press('Enter');
    await sheet.getByRole('radio', { name: '7 days' }).check();
    await sheet.getByRole('button', { name: 'Continue' }).press('Enter');
    await sheet.getByRole('button', { name: /^Borrow 100 drachmas at / }).press('Enter');
    await expect(said(page, 'status', /^Loan granted: 100 drachmas/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Borrow', exact: true })).toHaveCount(0);
    await expectNoHorizontalScroll(page);
    await page.getByRole('button', { name: /^Repay: Temple Treasury$/ }).press('Enter');
    const repay = page.getByRole('dialog', { name: 'Repay a loan' });
    await repay.getByRole('button', { name: 'All' }).click();
    await repay.getByRole('button', { name: 'Continue' }).press('Enter');
    await expect(repay.getByText(/settles the loan/)).toBeVisible();
    await repay.getByRole('button', { name: /^Repay / }).press('Enter');
    await expect(said(page, 'status', /the loan is settled/)).toBeVisible();
    await expect(page.getByText('No debt at the moment.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Borrow', exact: true })).toBeVisible();
  });

  await test.step('Le banquier fonde sa banque ; le joueur y dépose et en obtient un prêt gagé', async () => {
    const { banks } = config;
    if (!banks) throw new Error('banks attendu dans la configuration initiale');
    const bank = await command<{ bankId: string }>(other, 'bank.found', {
      name: bankName,
      // Le capital minimal reste en réserve : 3 000 oboles de plus couvrent le prêt gagé (1 200) et le prêt
      // maritime (1 500), le dépôt du joueur s'y ajoutant.
      capital: banks.minCapitalOboles + 3000,
      expectedCharterFee: banks.charterFeeOboles,
    });
    await page.goto('/agora');
    await page.getByRole('link', { name: 'Banks', exact: true }).press('Enter');
    await expect(page.getByRole('heading', { level: 1, name: 'Banks' })).toBeVisible();
    const card = page.locator(`[data-bank="${bank.bankId}"]`);
    await expect(card.getByRole('heading', { name: bankName })).toBeVisible();
    await card.getByRole('button', { name: `Deposit: ${bankName}` }).press('Enter');
    const deposit = page.getByRole('dialog', { name: 'Deposit in a bank' });
    await deposit.getByLabel(/^Amount deposited/).fill('600');
    await deposit.getByRole('button', { name: 'Continue' }).press('Enter');
    await deposit.getByRole('button', { name: 'Deposit 100 drachmas' }).press('Enter');
    await expect(said(page, 'status', `Deposited 100 drachmas in ${bankName}`)).toBeVisible();

    // Prêt gagé par du blé du joueur à Agrotera : offert par la banque, accepté aux conditions vues.
    await give(player, 'wheat', 100, AGROTERA_ID);
    const offer = await command<{ offerId: string }>(other, 'bank.offerLoan', {
      borrowerHouseId: playerId,
      principal: 1200,
      rateBps: banks.loanRateBps.min,
      termDays: 10,
      collateral: { kind: 'stock', cityId: AGROTERA_ID, goodId: 'wheat', quantity: 100 },
    });
    await page.reload();
    const received = page.locator(`[data-offer="${offer.offerId}"]`);
    await expect(received.getByText(/100 Wheat from your stock in Agrotera/)).toBeVisible();
    await received.getByRole('button', { name: /^Accept the offer from / }).press('Enter');
    const accept = page.getByRole('dialog', { name: 'Accept a loan offer' });
    await accept.getByRole('button', { name: 'Borrow 200 drachmas' }).press('Enter');
    await expect(said(page, 'status', /^Loan granted: 200 drachmas/)).toBeVisible();
    await expectNoHorizontalScroll(page);
  });

  await test.step('Le joueur arme un navire et part en mer avec le prêt maritime de la banque', async () => {
    await nav.getByRole('link', { name: 'Map' }).click();
    await page.getByRole('button', { name: 'Buy — 400 drachmas' }).focus();
    await page.keyboard.press('Enter');
    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'Confirm the purchase — 400 drachmas' })
      .click();
    await expect(said(page, 'status', 'Coaster bought for 400 drachmas.')).toBeVisible();
    const { rows: ships } = await sql<{ id: string }>`select id from game.ships
      where house_id = ${playerId}`.execute(db);
    expect(ships).toHaveLength(1);
    // Prêt maritime : gagé par ce voyage d'Agrotera à Phrourion, accepté au départ (`voyage.depart`).
    await command(other, 'bank.offerLoan', {
      borrowerHouseId: playerId,
      principal: 1500,
      rateBps: config.banks?.loanRateBps.min,
      termDays: 10,
      collateral: {
        kind: 'voyage',
        shipId: ships[0]?.id,
        fromCityId: AGROTERA_ID,
        toCityId: PHROURION_ID,
      },
    });
    await page.getByRole('link', { name: 'Coaster', exact: true }).click();
    await page.getByRole('button', { name: 'Prepare a departure' }).click();
    await page.getByRole('radio', { name: /^Phrourion — \d+ h at sea/ }).check();
    await page.getByRole('button', { name: 'Continue' }).click();
    await page.getByRole('button', { name: 'Continue' }).click();
    await page.getByRole('radio', { name: new RegExp(`^${bankName}: 250 drachmas`) }).check();
    await page.getByRole('button', { name: /^Sail to Phrourion/ }).click();
    await expect(
      said(page, 'status', /Maritime loan accepted: 250 drachmas paid out/),
    ).toBeVisible();
    await arrive(player);
    await page.getByRole('button', { name: 'Reload the fleet' }).click();
    await expect(said(page, 'status', /^Ship arrived at Phrourion/)).toBeVisible();
    // L'arrivée règle le prêt maritime sur la trésorerie du joueur.
    const { rows: loans } = await sql<{ status: string }>`select status from game.loans
      where borrower_house_id = ${playerId} and voyage_id is not null`.execute(db);
    expect(loans.map((loan) => loan.status)).toEqual(['repaid']);
    await expectNoHorizontalScroll(page);
  });

  await test.step('Le joueur accomplit sa liturgie', async () => {
    await setUpLiturgy(player);
    await page.goto('/');
    const alert = page.getByRole('link', {
      name: /^Liturgy entrusted to your house: Festival\. Due: 100 drachmas, to be performed before /,
    });
    await alert.press('Enter');
    await expect(page.getByRole('heading', { level: 1, name: 'Liturgy' })).toBeVisible();
    await page.getByRole('button', { name: 'Perform my liturgy' }).press('Enter');
    const sheet = page.getByRole('dialog', { name: 'Perform my liturgy' });
    await sheet.getByRole('button', { name: 'Continue' }).press('Enter');
    await sheet.getByLabel(/^Splendor/).fill('0');
    await sheet.getByRole('button', { name: 'Continue' }).press('Enter');
    await sheet.getByRole('button', { name: 'Pay 100 drachmas' }).press('Enter');
    await expect(said(page, 'status', /^Liturgy performed: 100 drachmas paid/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Perform my liturgy' })).toHaveCount(0);
    await expectNoHorizontalScroll(page);
  });

  await test.step('Le joueur, citoyen, vote l’ostracisme et l’entrée de sa cité dans la ligue', async () => {
    await page.goto('/cite');
    await citySection(page, 'Ostracism');
    const panel = page.getByRole('tabpanel', { name: 'Ostracism' });
    await panel.getByRole('button', { name: 'Write a name' }).press('Enter');
    const sheet = page.getByRole('dialog', { name: 'Write a name' });
    await sheet.getByLabel('Search for a citizen').fill(TARGET_NAME.slice(0, 6).toLowerCase());
    await sheet.getByRole('radio', { name: TARGET_NAME }).check();
    await sheet.getByRole('button', { name: 'Continue' }).press('Enter');
    await expect(sheet.getByText(`You are writing the name of ${TARGET_NAME}.`)).toBeVisible();
    await sheet.getByRole('button', { name: 'Write this name' }).press('Enter');
    await expect(said(page, 'status', 'Your ballot is cast. The vote is secret.')).toBeVisible();
    await expect(panel.getByText(/^Your house voted on /)).toBeVisible();
    await expect(panel).not.toContainText(TARGET_NAME);

    await citySection(page, 'Assembly');
    const assembly = page.getByRole('heading', { name: 'Assembly', level: 2 }).locator('..');
    await assembly
      .getByRole('button', { name: /^Vote for: Ask to join a league$/ })
      .first()
      .click();
    await expect(assembly.getByRole('status').filter({ hasText: 'Vote recorded.' })).toBeVisible();
    await expectNoHorizontalScroll(page);
  });

  await test.step('Le joueur contribue à un conflit de sa cité', async () => {
    await setUpConflict();
    await page.goto('/cite');
    await citySection(page, 'Conflicts');
    const panel = page.getByRole('tabpanel', { name: 'Conflicts' });
    await expect(panel.getByText('Your house contributed nothing.')).toBeVisible();
    await panel.getByRole('button', { name: 'Contribute' }).press('Enter');
    const sheet = page.getByRole('dialog', { name: 'Contribute to the conflict' });
    await sheet.getByLabel(/^Oboles to give/).fill('120');
    // Monnaie, vivres, galères, puis le récapitulatif : le joueur n'a ni vivres libres ni galère à engager.
    for (let step = 0; step < 3; step++)
      await sheet.getByRole('button', { name: 'Continue' }).press('Enter');
    await sheet.getByRole('button', { name: 'Give 20 drachmas' }).press('Enter');
    await expect(
      said(page, 'status', 'Contribution given: 20 drachmas for your camp.'),
    ).toBeVisible();
    await expect(panel.getByText('Your house contributed 20 drachmas.')).toBeVisible();
    await expect(panel.getByText(/^Scores/)).toHaveCount(0);
    await expectNoHorizontalScroll(page);
  });

  await test.step('Le joueur lit le palier de son Hybris et son présage', async () => {
    const omen = 'Dark smoke rises from the harbour, and the priests fall silent.';
    await setUpHubris(player, { fr: 'Une fumée sombre monte du port.', en: omen });
    await page.goto('/');
    await page
      .getByRole('link', { name: /An omen from Nemesis has been sent to you/ })
      .press('Enter');
    await expect(page.getByRole('heading', { name: /^Temple of / })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Hubris and omens' })).toBeVisible();
    await expect(page.getByText('Excessive', { exact: true })).toBeVisible();
    await expect(page.getByText(omen, { exact: true })).toBeVisible();
    await expect(page.getByText(/^Nemesis will decide by /)).toBeVisible();
    await expect(page.getByText(/^To avoid it, bring your Hubris back down/)).toBeVisible();
    await expectNoHorizontalScroll(page);
  });

  await test.step('Le joueur conclut un marché avec un marchand PNJ, par le formulaire', async () => {
    const offer = await setUpMerchant();
    await page.goto('/agora');
    // Au clavier seul : Tab jusqu'au lien « Merchants » et jusqu'au bouton d'achat, Entrée pour les activer.
    await tabTo(page, page.getByRole('link', { name: 'Merchants', exact: true }));
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { level: 1, name: 'Merchants' })).toBeVisible();
    const card = page.locator(`[data-offer="${offer}"]`);
    await expect(card.getByRole('heading', { name: 'Tin' })).toBeVisible();

    await tabTo(page, card.getByRole('button', { name: 'Buy: Tin' }));
    await page.keyboard.press('Enter');
    const sheet = page.getByRole('dialog', { name: 'Buy from the merchant' });
    await sheet.getByLabel(/^Quantity bought/).fill('5');
    await sheet.getByRole('button', { name: 'Continue' }).press('Enter');
    // 5 × 30 oboles : le total est dit avant l'envoi.
    await sheet.getByRole('button', { name: 'Buy for 25 drachmas' }).press('Enter');
    await expect(said(page, 'status', /^Trade made: 5 Tin bought for 25 drachmas/)).toBeVisible();

    // IA coupée : le marchand ne lit pas le message, l'écran dit le repli et garde le formulaire de contre-offre ;
    // aucune négociation n'est générée (ni message en file, ni réponse du marchand).
    await card.getByRole('button', { name: 'Negotiate: Tin' }).press('Enter');
    const negotiation = page.getByRole('dialog', { name: 'Negotiate with the merchant' });
    await negotiation.getByText('Write to the merchant', { exact: true }).click();
    await negotiation.getByLabel('Your message').fill('I buy 5 units at 3 drachmas each.');
    await negotiation.getByRole('button', { name: 'Send the message' }).press('Enter');
    await expect(
      negotiation.getByRole('status').filter({ hasText: /^The AI is off for now/ }),
    ).toBeVisible();
    await expect(negotiation.getByLabel(/^Quantity bought/)).toBeVisible();
    const { rows: dialogues } = await sql<{ n: string }>`select count(*)::text as n
      from game.merchant_dialogues where offer_id = ${offer}`.execute(db);
    expect(dialogues[0]?.n).toBe('0');
    await negotiation.getByRole('button', { name: 'Close' }).click();
    await expect(negotiation).toHaveCount(0);
    await expectNoHorizontalScroll(page);
  });

  await test.step('Le joueur lit le palmarès des Jeux et la fiche publique d’une maison', async () => {
    const { number, rank } = await setUpGamesResult(player);
    await page.goto('/cite');
    await citySection(page, 'Games');
    const olympiad = page
      .locator('h3', { hasText: new RegExp(`^Olympiad ${number}$`) })
      .locator('..');
    const row = olympiad
      .getByRole('listitem')
      .filter({ hasText: `${rank}.` })
      .filter({ hasText: player });
    await expect(row).toHaveCount(1);
    await expect(olympiad.getByRole('heading', { name: 'Best operating result' })).toBeVisible();
    await expect(olympiad.getByText(/score/i)).toHaveCount(0);
    await row.getByRole('link', { name: player, exact: true }).press('Enter');
    await expect(page.getByRole('heading', { level: 1, name: player })).toBeFocused();
    await expect(page.getByText('Citizen of Agrotera')).toBeVisible();
    const titles = page.getByRole('heading', { level: 2, name: 'Titles' }).locator('..');
    await expect(titles.getByRole('listitem')).toContainText([
      `Victor Best operating result, Olympiad ${number}`,
    ]);
    await expectNoHorizontalScroll(page);
  });

  await test.step('Le joueur achète un cosmétique au fournisseur de paiement factice', async () => {
    const star = 'Sixteen-rayed star';
    await page.getByRole('button', { name: 'Settings' }).press('Enter');
    await page
      .getByRole('dialog', { name: 'Settings' })
      .getByRole('link', { name: /^Shop/ })
      .press('Enter');
    await expect(page.getByRole('heading', { name: 'Shop' })).toBeVisible();
    await expect(page.getByText('No purchase gives a gameplay advantage')).toBeVisible();
    await page.getByRole('button', { name: `Buy: ${star}` }).press('Enter');
    const sheet = page.getByRole('dialog', { name: `Buy: ${star}` });
    await sheet.getByRole('button', { name: 'Continue' }).click();
    await expect(sheet.getByText(/Terms of sale: prices in euros/)).toBeVisible();
    await expect(sheet.getByText(/Right of withdrawal: /)).toBeVisible();
    // Le paiement se fait sur la page du fournisseur factice, dans un autre onglet, en anglais comme le navigateur.
    const opened = page.context().waitForEvent('page');
    await sheet.getByRole('button', { name: /^Pay / }).click();
    const payment = await opened;
    await payment.getByRole('button', { name: 'Pay', exact: true }).click();
    await expect(payment.getByRole('status')).toContainText('Payment accepted');
    await payment.close();
    await sheet.getByRole('button', { name: 'Check my payment' }).click();
    await expect(sheet.getByText('Payment received')).toBeVisible();
    await sheet.getByRole('button', { name: 'Close' }).click();
    await expect(page.getByRole('button', { name: `Buy: ${star}` })).toHaveCount(0);
    await expect(page.getByText('Already owned')).toBeVisible();
    await expectNoHorizontalScroll(page);
  });

  await test.step('Un ordre du joueur s’exécute : la notification part vers son appareil, en anglais', async () => {
    // Un troisième compte, dans son propre contexte : la session d'un contexte est celle de ses onglets.
    const thirdContext = await browser.newContext({
      baseURL: baseURL ?? '',
      viewport,
      locale: 'en-US',
      serviceWorkers: 'block',
    });
    const third = await thirdContext.newPage();
    const buyer = await foundHouse(third, 'Negociants', AGROTERA_ID);
    // L'ordre de vente que la tentative laisse ouvert (échec avant l'exécution) fausserait la suivante (`retries`), dont
    // l'acheteur le servirait avant le sien : les ordres ouverts des deux maisons sont annulés, quoi qu'il arrive.
    try {
      await give(player, 'wheat', 20, AGROTERA_ID);
      await nav.getByRole('link', { name: 'Agora' }).click();
      await expect(page.getByRole('heading', { name: 'Agora of Agrotera' })).toBeVisible();
      await fillOrder(page, 'Sell', 10, 20, 'en');
      await page.keyboard.press('Enter');
      await placeOrderEn(page);
      await expect(said(page, 'status', /^Sell order placed: 10 × Wheat at /)).toBeVisible();
      const { rows: orders } = await sql<{ id: string }>`select id from game.orders
        where side = 'sell' and good_id = 'wheat' and price = 20 and city_id = ${AGROTERA_ID}
          and house_id = ${playerId} and status = 'open'`.execute(db);
      expect(orders).toHaveLength(1);
      await navOf(third).getByRole('link', { name: 'Agora' }).click();
      await expect(third.getByRole('heading', { name: 'Agora of Agrotera' })).toBeVisible();
      await fillOrder(third, 'Buy', 10, 21, 'en');
      await third.keyboard.press('Enter');
      await placeOrderEn(third);
      await expect(said(third, 'status', /^Bought: 10 × Wheat for /)).toBeVisible();
      const pushes = await pushOrderExecuted(player, orders[0]?.id ?? '', 'en');
      expect(pushes).toEqual([
        {
          type: 'order_executed',
          title: 'Order executed',
          body: 'Wheat: 10 sold in Agrotera at 20 obols each.',
        },
      ]);
      await expectNoHorizontalScroll(page);
    } finally {
      for (const [shown, name] of [
        [page, player],
        [third, buyer],
      ] as const)
        await cancelOpenOrders(shown, name).catch(() => undefined);
      await thirdContext.close();
    }
  });

  await test.step('IA coupée : aucun appel au fournisseur pendant le parcours', async () => {
    const calls = await sql<{ n: string }>`select count(*)::text as n from telemetry.ai_calls
      where called_at >= ${startedAt}`.execute(db);
    expect(calls.rows[0]?.n).toBe('0');
  });
  await context.close();
});
