// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { SYSTEM_ACCOUNT_KEYS } from '@oikos/sim';
import { initI18n } from '../i18n';
import { ECONOMY } from '../test/fakes';
import { Economy } from './Economy';
import { SinkShares } from './EconomyCharts';

const adminGet = vi.hoisted(() => vi.fn());
vi.mock('../api', () => ({ adminGet }));

let i18n: Awaited<ReturnType<typeof initI18n>>;
beforeAll(async () => {
  i18n = await initI18n('fr');
});
beforeEach(() => adminGet.mockReset());
afterEach(async () => {
  cleanup();
  await i18n.changeLanguage('fr');
});

/** Texte lu à l'écran : les espaces insécables et fines des nombres deviennent des espaces simples. */
const text = (node: Element | null | undefined) => node?.textContent?.replace(/\s/g, ' ');
/** Les quatre chiffres de l'indice (la première grille), avec ou sans leur intitulé. */
const figures = (part = 'div') =>
  Array.from(document.querySelector('dl.grid')?.querySelectorAll(part) ?? [], text);
/** Les trois chiffres de l'inégalité des fortunes (la grille de son bloc). */
const wealthFigures = () =>
  Array.from(
    screen
      .getByRole('heading', { name: /^(Inégalité des fortunes|Wealth inequality)$/ })
      .parentElement?.querySelectorAll('dl.grid div') ?? [],
    text,
  );
const rows = (name: string | RegExp) =>
  within(screen.getByRole('table', { name }))
    .getAllByRole('row')
    .map((row) => Array.from(row.children, text));
type World = (typeof ECONOMY)['worlds'][number];
type Index = World['priceIndex'];
const WORLD = ECONOMY.worlds[0] as World;
const SUPPLY = 'Masse monétaire, monde « archipel »';
/** Monde de démonstration, avec l'indice ou la masse donnés. */
const world = (priceIndex: Partial<Index> = {}, other = '0'): World => ({
  ...WORLD,
  moneySupply: { ...WORLD.moneySupply, other },
  priceIndex: { ...WORLD.priceIndex, ...priceIndex },
});
/** Affiche la réponse de démonstration, avec les mondes et les champs donnés. */
async function showAll(worlds: World[], patch: Partial<typeof ECONOMY> = {}) {
  cleanup();
  adminGet.mockResolvedValue({ ok: true, data: { ...ECONOMY, ...patch, worlds } });
  render(<Economy accessToken="token" />);
  await screen.findByRole('heading', { name: `Monde « ${worlds[0]?.slug ?? ''} »` });
}
/** Affiche le monde de démonstration, avec l'indice ou la masse donnés. */
const show = (priceIndex: Partial<Index> = {}, other = '0') => showAll([world(priceIndex, other)]);

it('une lecture sans réponse le dit, et « Réessayer » la relance', async () => {
  adminGet.mockResolvedValueOnce({ ok: false, code: 'NETWORK' });
  adminGet.mockResolvedValue({ ok: true, data: ECONOMY });
  render(<Economy accessToken="token" />);
  expect((await screen.findByRole('alert')).textContent).toMatch(/^L'API ne répond pas\./);
  expect(screen.queryByRole('table')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Réessayer' }));
  expect(await screen.findByRole('table', { name: SUPPLY })).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(adminGet.mock.calls).toEqual(Array(2).fill(['economy', 'token']));
});

it('un « Actualiser » en échec garde les chiffres et dit qu’ils sont anciens', async () => {
  const stale = /^Les chiffres affichés sont ceux de la lecture précédente/;
  await show();
  expect(screen.queryByText(stale)).toBeNull();
  adminGet.mockResolvedValueOnce({ ok: false, code: 'RATE_LIMITED' });
  fireEvent.click(screen.getByRole('button', { name: 'Actualiser' }));
  expect((await screen.findByRole('alert')).textContent).toMatch(/^Trop de demandes/);
  expect(screen.getByText(stale)).toBeTruthy();
  expect(rows(SUPPLY)[4]).toEqual(['Total', '5 615']);
  await i18n.changeLanguage('en');
  expect(screen.getByText(/^The figures shown come from the previous read/)).toBeTruthy();
  // Une lecture réussie efface l'avertissement.
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  expect(screen.queryByText(/^The figures shown/)).toBeNull();
});

it('dans la cible : indice, masse par nature, nets négatifs et jours du plus récent au plus ancien', async () => {
  await show();
  expect(figures()).toEqual([
    'Indice des prix, 30 derniers jours (référence : 100)112,12',
    'Indice des prix, 30 jours précédents109,09',
    'Inflation sur 30 jours+2,78 %',
    "Situation de l'inflationDans la cible (0 % à 3 %)",
  ]);
  expect(screen.queryByRole('alert')).toBeNull();
  // Sans « autres comptes » quand il n'y en a pas ; le total en dernier.
  expect(rows(SUPPLY)).toEqual([
    ['Trésoreries des maisons', '5 543'],
    ["Séquestres de l'agora", '70'],
    ['Trésors des cités', '2'],
    ['Bourses des PNJ', '0'],
    ['Total', '5 615'],
  ]);
  // Net négatif affiché avec son signe ; compte inconnu de l'écran : sa clé.
  expect(rows("Robinets et puits : net depuis l'origine, monde « archipel »")).toEqual([
    ['Dotation de départ (robinet)', '6 000'],
    ['Prêts du Trésor du temple (robinet)', '-200'],
    ['Entretien des sites (puits)', '185'],
    ['sink_future (puits)', '0'],
  ]);
  // Jours détaillés (14) et fenêtre de prix (30) se lisent chacun à sa place.
  expect(screen.getByRole('heading', { name: /jours lus : 14\)$/ })).toBeTruthy();
  const cards = screen.getAllByRole('heading', { level: 4 }).map((day) => text(day.parentElement));
  expect(cards).toEqual([
    '15 nov. 2026Dotation de départ (robinet)6 000Entretien des sites (puits)155',
    '14 nov. 2026Prêts du Trésor du temple (robinet)-200Entretien des sites (puits)30',
  ]);
  await show({}, '-4');
  expect(rows(SUPPLY)[4]).toEqual(['Autres comptes', '-4']);
  // Les coffres des banques (#726) ne paraissent que s'ils portent de la monnaie, avant les autres comptes.
  await showAll([
    { ...WORLD, moneySupply: { ...WORLD.moneySupply, bankVaults: '1500', total: '7115' } },
  ]);
  expect(rows(SUPPLY).slice(4)).toEqual([
    ['Coffres des banques', '1 500'],
    ['Total', '7 115'],
  ]);
  // L'indice garde ses deux décimales.
  await show({ currentBps: 10_000, previousBps: 11_210 });
  expect(figures('dd').slice(0, 2)).toEqual(['100,00', '112,10']);
});

it('les jours de jeu se lisent en temps universel, même sous un fuseau à l’ouest de Greenwich', async () => {
  const zone = process.env['TZ'];
  process.env['TZ'] = 'America/Los_Angeles';
  try {
    // Minuit UTC du 15 novembre est encore le 14 à Los Angeles : le fuseau du poste ne compte pas.
    expect(new Date(20_772 * 86_400_000).getDate()).toBe(14);
    await show();
    const cards = screen.getAllByRole('heading', { level: 4 }).map((day) => day.textContent);
    expect(cards).toEqual(['15 nov. 2026', '14 nov. 2026']);
  } finally {
    if (zone === undefined) delete process.env['TZ'];
    else process.env['TZ'] = zone;
  }
});

it('une fenêtre d’un jour s’accorde au singulier ; sans mouvement, aucune liste vide', async () => {
  // Aucune cité non plus : le tableau des fortunes par cité, une liste à 360 px, est absent.
  const inequality = { ...WORLD.inequality, cities: [] };
  const quiet = {
    ...world({ inflationBps: 420, status: 'above' }),
    systemAccounts: [],
    inequality,
  };
  await showAll([quiet], { priceWindowDays: 1, windowDays: 1 });
  expect(figures('dt').slice(0, 3)).toEqual([
    'Indice des prix, dernier jour (référence : 100)',
    'Indice des prix, jour précédent',
    'Inflation sur 1 jour',
  ]);
  expect(text(screen.getByRole('alert'))).toBe(
    'Alerte : inflation de +4,2 % sur 1 jour. Au-dessus de la cible (0 % à 3 %).',
  );
  expect(screen.getByRole('heading', { name: /\(jour lu : 1\)$/ })).toBeTruthy();
  expect(screen.getByText('Aucun mouvement sur la période.')).toBeTruthy();
  expect(screen.queryByRole('list')).toBeNull();
  await i18n.changeLanguage('en');
  expect(text(screen.getByRole('alert'))).toBe(
    'Alert: inflation of +4.2% over 1 day. Above target (0% to 3%).',
  );
  expect(screen.getByRole('heading', { name: /\(day read: 1\)$/ })).toBeTruthy();
});

it('hors de la cible : une alerte écrite dit l’inflation, le sens de l’écart et la cible', async () => {
  await show({ inflationBps: 420, status: 'above' });
  expect(text(screen.getByRole('alert'))).toBe(
    'Alerte : inflation de +4,2 % sur 30 jours. Au-dessus de la cible (0 % à 3 %).',
  );
  await i18n.changeLanguage('en');
  expect(text(screen.getByRole('alert'))).toBe(
    'Alert: inflation of +4.2% over 30 days. Above target (0% to 3%).',
  );
  await i18n.changeLanguage('fr');
  await show({ inflationBps: -150, status: 'below' });
  expect(text(screen.getByRole('alert'))).toBe(
    'Alerte : inflation de -1,5 % sur 30 jours. Sous la cible (0 % à 3 %).',
  );
  expect(figures('dd')[3]).toBe('Sous la cible (0 % à 3 %)');
  await i18n.changeLanguage('en');
  expect(text(screen.getByRole('alert'))).toBe(
    'Alert: inflation of -1.5% over 30 days. Below target (0% to 3%).',
  );
  expect(screen.getAllByText('Site upkeep (sink)')).toHaveLength(3);
});

it('mesure inconnue : dite telle, sans alerte, avec la fenêtre en cause pour chaque bien sans échange', async () => {
  const unknown = { previousBps: null, inflationBps: null, status: 'unknown' } as const;
  const unpricedByWindow = { current: ['wheat'], previous: ['wheat', 'bread'] };
  await show({ ...unknown, unpricedGoods: ['wheat', 'bread'], unpricedByWindow });
  expect(figures('dd')).toEqual(['112,12', 'Sans mesure', 'Sans mesure', 'Sans mesure']);
  expect(
    screen.getByText(/^Mesure incomplète\. Biens du panier de référence sans échange/),
  ).toBeTruthy();
  const goods = () => screen.getAllByRole('listitem').map((item) => text(item));
  expect(goods().slice(0, 2)).toEqual([
    'wheat : 30 derniers jours et 30 jours précédents',
    'bread : 30 jours précédents',
  ]);
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.queryByText(/pas de panier/)).toBeNull();
  await i18n.changeLanguage('en');
  expect(goods().slice(0, 2)).toEqual([
    'wheat: last 30 days and previous 30 days',
    'bread: previous 30 days',
  ]);
});

it('« pas de panier » est lu dans la réponse, jamais déduit d’une liste de biens vide', async () => {
  const unknown = { currentBps: null, previousBps: null, inflationBps: null } as const;
  const none: Partial<Index> = { ...unknown, status: 'unknown', unpricedGoods: [] };
  await show(none);
  expect(screen.queryByText(/pas de panier de référence/)).toBeNull();
  expect(screen.queryByText(/^Mesure incomplète/)).toBeNull();
  await showAll([world(none)], { basketEmpty: true });
  expect(screen.getByText(/^Mesure impossible : .* pas de panier de référence\.$/)).toBeTruthy();
});

it('fenêtre partielle : dite à côté de l’indice et dans l’alerte, en français et en anglais', async () => {
  await show({ inflationBps: 420, status: 'above', partialWindow: 'previous' });
  const previous =
    "La fenêtre précédente ne couvre qu'une partie des 30 jours : l'historique des prix de ce monde commence à l'intérieur.";
  expect(text(screen.getByRole('alert'))).toBe(
    `Alerte : inflation de +4,2 % sur 30 jours. Au-dessus de la cible (0 % à 3 %). ${previous}`,
  );
  // Juste après les chiffres de l'indice.
  expect(text(document.querySelector('dl.grid')?.nextElementSibling)).toBe(previous);
  await i18n.changeLanguage('en');
  expect(text(screen.getByRole('alert'))).toMatch(
    /3%\)\. The previous window covers only part of the 30 days: this world's price history starts inside it\.$/,
  );
  await i18n.changeLanguage('fr');
  const unknown = { previousBps: null, inflationBps: null, status: 'unknown' } as const;
  const empty = { current: [], previous: ['wheat'] };
  await show({
    ...unknown,
    unpricedGoods: ['wheat'],
    unpricedByWindow: empty,
    partialWindow: 'current',
  });
  expect(screen.queryByRole('alert')).toBeNull();
  expect(text(document.querySelector('dl.grid')?.nextElementSibling)).toBe(
    "La fenêtre courante ne couvre qu'une partie des 30 jours : l'historique des prix de ce monde commence à l'intérieur.",
  );
  await i18n.changeLanguage('en');
  expect(text(document.querySelector('dl.grid')?.nextElementSibling)).toBe(
    "The current window covers only part of the 30 days: this world's price history starts inside it.",
  );
  await i18n.changeLanguage('fr');
  await show();
  expect(screen.queryByText(/ne couvre qu'une partie/)).toBeNull();
});

it('fenêtre partielle d’un jour : accordée au singulier, en français et en anglais', async () => {
  const note = () => text(document.querySelector('dl.grid')?.nextElementSibling);
  const above = world({ inflationBps: 420, status: 'above', partialWindow: 'previous' });
  await showAll([above], { priceWindowDays: 1 });
  const previous =
    "La fenêtre précédente ne couvre qu'une partie de son jour : l'historique des prix de ce monde commence à l'intérieur.";
  expect(note()).toBe(previous);
  expect(text(screen.getByRole('alert'))).toBe(
    `Alerte : inflation de +4,2 % sur 1 jour. Au-dessus de la cible (0 % à 3 %). ${previous}`,
  );
  await i18n.changeLanguage('en');
  const previousEn =
    "The previous window covers only part of its day: this world's price history starts inside it.";
  expect(note()).toBe(previousEn);
  expect(text(screen.getByRole('alert'))).toBe(
    `Alert: inflation of +4.2% over 1 day. Above target (0% to 3%). ${previousEn}`,
  );
  await i18n.changeLanguage('fr');
  const unknown = { previousBps: null, inflationBps: null, status: 'unknown' } as const;
  const current = world({ ...unknown, partialWindow: 'current' });
  await showAll([current], { priceWindowDays: 1 });
  expect(note()).toBe(
    "La fenêtre courante ne couvre qu'une partie de son jour : l'historique des prix de ce monde commence à l'intérieur.",
  );
  await i18n.changeLanguage('en');
  expect(note()).toBe(
    "The current window covers only part of its day: this world's price history starts inside it.",
  );
});

it('plusieurs mondes : alertes rappelées en tête de page, légendes propres à chaque monde', async () => {
  const id = (n: number) => `01900000-0000-7000-8000-00000000000${n}`;
  const worlds = [
    world(),
    { ...world({ inflationBps: 420, status: 'above' }), worldId: id(2), slug: 'delos' },
    { ...world({ inflationBps: -150, status: 'below' }), worldId: id(3), slug: 'naxos' },
  ];
  await showAll(worlds);
  const summary = screen.getByRole('region', { name: 'Inflation hors de la cible dans 2 mondes' });
  expect(within(summary).getAllByRole('listitem').map(text)).toEqual([
    'Monde « delos » : inflation de +4,2 %. Au-dessus de la cible (0 % à 3 %).',
    'Monde « naxos » : inflation de -1,5 %. Sous la cible (0 % à 3 %).',
  ]);
  // Chaque lien mène à la section de son monde, placée après le rappel.
  for (const link of within(summary).getAllByRole('link')) {
    const section = document.querySelector(link.getAttribute('href') ?? '');
    expect(section?.querySelector('h2')?.textContent).toBe(link.textContent);
    expect(summary.compareDocumentPosition(section as Node)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  }
  expect(screen.getAllByRole('alert')).toHaveLength(2);
  for (const slug of ['archipel', 'delos', 'naxos']) {
    expect(screen.getByRole('table', { name: `Masse monétaire, monde « ${slug} »` })).toBeTruthy();
  }
  await i18n.changeLanguage('en');
  expect(screen.getByRole('region', { name: 'Inflation off target in 2 worlds' })).toBeTruthy();
  expect(screen.getByRole('table', { name: 'Money supply, world “delos”' })).toBeTruthy();
  // Un seul monde : son alerte est déjà en tête, pas de rappel.
  await i18n.changeLanguage('fr');
  await showAll([worlds[1] as World]);
  expect(screen.queryByRole('region')).toBeNull();
});

it('une clé de compte inconnue et longue peut passer à la ligne n’importe où', async () => {
  const key = `sink_${'inconnu'.repeat(10)}`;
  const long: World['systemAccounts'][number] = {
    key,
    kind: 'sink',
    total: '3',
    days: [{ gameDay: 20_772, amount: '3' }],
  };
  await showAll([{ ...world(), systemAccounts: [...WORLD.systemAccounts, long] }]);
  // Rangée du cumul (th) et fiche du jour (dt) ; la mise en page elle-même est vérifiée à 360 px (e2e).
  const labels = screen.getAllByText(`${key} (puits)`);
  expect(labels.map((label) => label.tagName)).toEqual(['TH', 'DT']);
  for (const label of labels) expect(label.classList).toContain('wrap-anywhere');
});

it('le tableau des cumuls montre chaque robinet et chaque puits du catalogue, même sans mouvement, en français et en anglais', async () => {
  const everything = SYSTEM_ACCOUNT_KEYS.map((key) => ({
    key,
    kind: key.startsWith('faucet_') ? ('faucet' as const) : ('sink' as const),
    total: '0',
    days: [],
  }));
  await showAll([{ ...WORLD, systemAccounts: everything }]);
  for (const language of ['fr', 'en']) {
    await i18n.changeLanguage(language);
    const shown = rows(/^(Robinets et puits|Faucets and sinks)/).map((row) => row[0] ?? '');
    // Une ligne par compte du catalogue, jamais le libellé de repli (la clé brute).
    expect(shown).toHaveLength(SYSTEM_ACCOUNT_KEYS.length);
    for (const key of SYSTEM_ACCOUNT_KEYS)
      expect(shown.some((label) => label.includes(key))).toBe(false);
    expect(new Set(shown).size).toBe(SYSTEM_ACCOUNT_KEYS.length);
  }
});

/**
 * Les onze robinets et puits que la phase 3 met en jeu (#766, critère 3), nommés à la main : un compte oublié du
 * catalogue, de `SYSTEM_ACCOUNT_KEYS` ou des libellés fait échouer ce test, et un libellé de repli (la clé brute) aussi.
 * Neuf sont des ajouts de la phase (un par migration, de `npc_house_grant` aux Jeux) ; `faucet_temple_loans` et
 * `sink_temple_interest` sont dans le catalogue depuis sa première migration (`system_accounts`) et ne bougent qu'avec
 * les prêts du Trésor du temple (#724), de la phase 3. Libellés `fr` et `en` écrits ici, non lus dans les fichiers de
 * traduction.
 */
const PHASE_3_ACCOUNTS = [
  [
    'faucet_npc_house_grant',
    'Dotation des maisons PNJ de secours (robinet)',
    'Rescue NPC house grant (faucet)',
  ],
  [
    'sink_npc_house_surplus',
    'Surplus des maisons PNJ de secours (puits)',
    'Rescue NPC house surplus (sink)',
  ],
  ['sink_liturgies', 'Liturgies (puits)', 'Liturgies (sink)'],
  ['faucet_temple_loans', 'Prêts du Trésor du temple (robinet)', 'Temple Treasury loans (faucet)'],
  [
    'sink_temple_interest',
    'Intérêts du Trésor du temple (puits)',
    'Temple Treasury interest (sink)',
  ],
  ['sink_bank_charter', 'Droit de fondation des banques (puits)', 'Bank charter fees (sink)'],
  ['sink_nemesis', 'Sanctions de Némésis (puits)', 'Nemesis sanctions (sink)'],
  [
    'sink_conflict_contributions',
    'Contributions aux conflits (mercenaires) (puits)',
    'Conflict contributions (mercenaries) (sink)',
  ],
  [
    'faucet_merchant_purchases',
    'Achats des marchands étrangers en escale (robinet)',
    'Purchases of visiting foreign merchants (faucet)',
  ],
  [
    'sink_merchant_sales',
    'Ventes des marchands étrangers en escale (puits)',
    'Sales of visiting foreign merchants (sink)',
  ],
  [
    'faucet_games_rewards',
    "Récompenses des Jeux de l'Olympiade (robinet)",
    'Olympiad Games rewards (faucet)',
  ],
] as const;

/** Les vingt autres comptes du catalogue, ceux de la phase 2 et d'avant (clés seules : leurs libellés sont lus ci-dessus). */
const PHASE_2_ACCOUNTS = [
  'faucet_npc_purchases',
  'faucet_rewards',
  'faucet_starting_grant',
  'faucet_good_buyback',
  'faucet_npc_public_income',
  'sink_npc_wages',
  'sink_npc_lodging',
  'sink_upkeep',
  'sink_market_tax',
  'sink_offerings',
  'sink_public_works',
  'sink_site_acquisition',
  'sink_ship_purchase',
  'sink_voyage_provisions',
  'sink_port_dues',
  'sink_ship_upkeep',
  'sink_property_purchase',
  'sink_property_upkeep',
  'sink_property_works',
  'sink_festivals',
] as const;

it('les comptes des phases 2 et 3 réunis égalent le catalogue des comptes système, sans recouvrement', () => {
  const phase3 = PHASE_3_ACCOUNTS.map(([key]) => key);
  const all = [...PHASE_2_ACCOUNTS, ...phase3];
  expect(new Set(all).size).toBe(all.length);
  expect([...all].sort()).toEqual([...SYSTEM_ACCOUNT_KEYS].sort());
});

it('le tableau de bord nomme chaque robinet et chaque puits de la phase 3, en français et en anglais (#766)', async () => {
  expect(PHASE_3_ACCOUNTS).toHaveLength(11);
  for (const [key] of PHASE_3_ACCOUNTS) expect(SYSTEM_ACCOUNT_KEYS).toContain(key);
  const accounts = PHASE_3_ACCOUNTS.map(([key]) => ({
    key,
    kind: key.startsWith('faucet_') ? ('faucet' as const) : ('sink' as const),
    total: '0',
    days: [],
  }));
  await showAll([{ ...WORLD, systemAccounts: accounts }]);
  for (const [language, column] of [
    ['fr', 1],
    ['en', 2],
  ] as const) {
    await i18n.changeLanguage(language);
    const shown = rows(/^(Robinets et puits|Faucets and sinks)/).map((row) => row[0]);
    expect(shown).toEqual(PHASE_3_ACCOUNTS.map((account) => account[column]));
  }
});

it('robinets et puits par jour : dessin résumé, doublé d’un tableau ; part de chaque puits écrite', async () => {
  await show();
  expect(screen.getByRole('img').getAttribute('aria-label')?.replace(/\s/g, ' ')).toBe(
    'Sur 2 jours, les robinets vont de -200 à 6 000 oboles par jour, les puits de 30 à 155 ; le tableau qui suit donne les valeurs.',
  );
  // Du jour le plus récent au plus ancien ; la création nette est robinets moins puits.
  expect(rows('Robinets et puits par jour')).toEqual([
    ['Jour de jeu▼', 'Robinets', 'Puits', 'Création nette'],
    ['15 nov. 2026', '6 000', '155', '5 845'],
    ['14 nov. 2026', '-200', '30', '-230'],
  ]);
  // Un seul puits a détruit de la monnaie : toute la part est à lui, sans libellé de type.
  const shares = screen.getByRole('heading', { name: "Part de chaque puits, depuis l'origine" });
  expect(text(shares.nextElementSibling)).toBe('Entretien des sites100 %');
});

it('part de chaque puits : la barre se mesure à la plus grande part, des parts proches restent lisibles', () => {
  render(
    <SinkShares
      sinks={[
        { name: 'A', total: 600n },
        { name: 'B', total: 300n },
        { name: 'C', total: 100n },
      ]}
    />,
  );
  const widths = Array.from(
    document.querySelectorAll<HTMLElement>('dd[aria-hidden] > div'),
    (bar) => Math.round(Number.parseFloat(bar.style.width)),
  );
  expect(widths).toEqual([100, 50, 17]);
});

it('inégalité des fortunes : Gini du monde et tableau des cités, inconnu sans maison, en français et en anglais', async () => {
  await show();
  expect(wealthFigures()).toEqual([
    'Coefficient de Gini du monde0,1234',
    'Maisons comptées3',
    'Stocks sans prix de référence2',
  ]);
  expect(rows('Inégalité des fortunes par cité, monde « archipel »')).toEqual([
    ['Cité▲', 'Gini', 'Maisons comptées', 'Stocks sans prix de référence'],
    ['halos', 'Sans mesure (aucune maison)', '0', '0'],
    ['kalliste', '0,1234', '3', '2'],
  ]);
  // Tri par Gini : du plus grand au plus petit, la cité sans mesure en dernier.
  const table = screen.getByRole('table', { name: /^Inégalité des fortunes par cité/ });
  fireEvent.click(within(table).getByRole('button', { name: 'Gini' }));
  expect(rows(/^Inégalité des fortunes par cité/).map((row) => row.slice(0, 2))).toEqual([
    ['Cité', 'Gini▼'],
    ['kalliste', '0,1234'],
    ['halos', 'Sans mesure (aucune maison)'],
  ]);
  // Un monde sans maison ni cité : mesure inconnue, jamais nulle, et aucun tableau vide.
  const empty = { giniBps: null, houses: 0, unpricedStocks: 0, cities: [] };
  await showAll([{ ...world(), inequality: empty }]);
  expect(wealthFigures()).toEqual([
    'Coefficient de Gini du mondeSans mesure (aucune maison)',
    'Maisons comptées0',
    'Stocks sans prix de référence0',
  ]);
  expect(screen.queryByRole('table', { name: /^Inégalité des fortunes par cité/ })).toBeNull();
  await show();
  await i18n.changeLanguage('en');
  expect(wealthFigures()).toEqual([
    'World Gini coefficient0.1234',
    'Houses counted3',
    'Stocks without a reference price2',
  ]);
  expect(rows('Wealth inequality by city, world “archipel”')[1]).toEqual([
    'halos',
    'Not measured (no house)',
    '0',
    '0',
  ]);
});

it('un total au-delà des entiers sûrs s’affiche sans perte (#1056)', async () => {
  const big = '9007199254740993';
  await showAll([{ ...WORLD, moneySupply: { ...WORLD.moneySupply, total: big, houses: big } }]);
  expect(rows(SUPPLY).at(-1)?.[1]?.replace(/\D/g, '')).toBe(big);
});
