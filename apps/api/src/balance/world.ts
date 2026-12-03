import {
  GAMES_EVENTS,
  type GamesRules,
  type Merchants,
  type NpcHouses,
  type WorldEvents,
} from '@oikos/config';
import { bottomryArrivals, cityProperties, npcDemand, voyageArrivals } from '@oikos/engine';
import { config, type City, type Role } from './city';
import type { Seller } from './strategy';

/*
 * Bancs des quatre et des douze cités (#281, #283, #712) : paramètres de scénario, maisons par terroir et armateurs.
 * Ce sont des choix du banc, pas de l'équilibrage du jeu, qui reste entièrement dans `packages/config`. Le scénario
 * joué est celui des quatre cités, ou celui des douze si `BALANCE_SCENARIO` vaut `twelve` (banc de nuit, 5.5).
 */
/** Graine de monde du banc des quatre cités, fixée pour que ses tirages soient reproductibles (#267). */
export const WORLD_SEED = 'banc-equilibrage-281';
/** Les quatre premières cités de la configuration initiale. */
const FOUR_SLUGS = ['kalliste', 'elaia', 'ampelos', 'halos'] as const;
export type Slug = string;
/**
 * Diviseur de la population de chaque cité : une cité de 1 250 habitants, que sept ou huit maisons couvrent, et la
 * demande des quatre cités vaut la moitié de celle de la cité prototype (#78) ; le banc, avec ses armateurs, reste
 * ainsi à la durée d'un banc à une cité.
 */
export const POPULATION_DIVISOR = 8;
/** Mise en route, non mesurée, puis jours mesurés. */
export const WARMUP = 10;
export const MEASURED = 30;
/** Jours d'une fenêtre de moyenne (début et fin de la période mesurée). */
export const WINDOW = 10;

/**
 * Récompense, en oboles, du premier rang de chaque épreuve des Jeux que joue le banc tant que la configuration les tient
 * toutes à zéro (#1188) : de quoi voir le robinet `faucet_games_rewards` payer, rapproché du palmarès. Un paramètre du
 * banc : le calibrage des récompenses du jeu est celui de la phase 3, dans `packages/config`.
 */
export const GAMES_REWARD_OBOLES = 200;
/** Une configuration des Jeux qui règle au moins une récompense non nulle. */
export const paysGames = (games: GamesRules | undefined) =>
  games?.events.some((event) => event.ranks.some((rank) => rank.rewardOboles > 0)) ?? false;
/**
 * Jeux joués par le banc : ceux de la configuration dès qu'elle règle une récompense ; sinon ses épreuves (toutes, à
 * défaut), avec `GAMES_REWARD_OBOLES` au premier rang de chacune.
 */
export function benchGames(games: GamesRules | undefined): GamesRules {
  if (!games) throw new Error('The played configuration has no games');
  if (paysGames(games)) return games;
  const events = games.events.length
    ? games.events
    : GAMES_EVENTS.map((id) => ({ id, ranks: [{ rewardOboles: 0, title: null }] }));
  return {
    olympiadDays: games.olympiadDays,
    events: events.map((event) => ({
      ...event,
      ranks: event.ranks.map((rank, index) => ({
        ...rank,
        rewardOboles: index === 0 ? GAMES_REWARD_OBOLES : rank.rewardOboles,
      })),
    })),
  };
}

/**
 * Logement du scénario (4.5) : l'hébergement, l'entretien et la vétusté sont ceux de la configuration initiale (#668).
 * Ses prix d'achat et de rénovation (3 000 oboles une maison de ville ; 300 oboles, 20 bois et 30 argile pour la rénover)
 * s'amortissent en plus de cent jours, au-delà des 40 que joue le banc, et ses cités ne produisent pas assez de bois
 * et d'argile pour leurs ateliers : le banc divise les prix par cinq, pour que ses maisons achètent, louent et rénovent
 * pendant la partie, et rénove avec du blé, que toutes ses maisons récoltent. Ce sont des paramètres du banc, pas du
 * jeu.
 */
export const HOUSING = {
  priceDivisor: 5,
  renovationWheat: { townhouse: 50, tenement: 150 } as Record<string, number>,
};

/**
 * Dotation de départ de chaque maison du scénario, en oboles : de quoi acquérir son portefeuille de sites dès ses
 * premiers jours et tenir en séquestre une journée d'intrants à leur prix d'achat le plus haut sans tomber sous sa
 * réserve (un boulanger : 3 000 oboles de sites, 6 500 de farine, 1 700 de charbon) ; pour un armateur, son navire et
 * deux jours de cargaison. Le banc mesure un monde en régime, pas sa mise en route. C'est un paramètre du banc, pas du
 * jeu.
 */
export const GRANT_OBOLES = 15_000;

/**
 * Maisons PNJ de secours du scénario (8.3, #717) : celles de la configuration, à deux paramètres du banc près. Leurs
 * sites sont divisés comme la population (`POPULATION_DIVISOR`, arrondi au-dessus) : la configuration les règle pour
 * une cité entière. Et leur règle de récolte n'est pas jouée : la base daterait la récolte de l'instant réel, et le banc
 * récolte leurs sites à l'heure de jeu, comme ceux de ses maisons (`balance/city.ts`, `balance/npc.ts`). Leurs ventes
 * sont celles de la configuration, menées par le moteur.
 */
export const benchNpcHouses = (npcHouses: NpcHouses): NpcHouses =>
  Object.fromEntries(
    Object.entries(npcHouses).map(([slug, city]) => [
      slug,
      {
        ...city,
        chains: city.chains.map((chain) => ({
          ...chain,
          sites: Object.fromEntries(
            Object.entries(chain.sites).map(([recipeId, count]) => [
              recipeId,
              Math.ceil(count / POPULATION_DIVISOR),
            ]),
          ),
          ...(chain.rules && {
            rules: Object.fromEntries(
              Object.entries(chain.rules).map(([recipeId, rules]) => [
                recipeId,
                rules.filter((rule) => rule.kind !== 'collect'),
              ]),
            ),
          }),
        })),
      },
    ]),
  );

/**
 * Marchands du scénario (#765, 8.1) : ceux de la configuration, les quantités de leurs offres divisées comme la population
 * (`POPULATION_DIVISOR`, arrondies au-dessus) : la configuration les règle pour une cité entière. Un paramètre du banc.
 */
export const benchMerchants = (merchants: Merchants | undefined): Merchants | undefined =>
  merchants && {
    ...merchants,
    models: Object.fromEntries(
      Object.entries(merchants.models).map(([id, model]) => [
        id,
        {
          ...model,
          offers: model.offers.map((offer) => ({
            ...offer,
            minQuantity: Math.ceil(offer.minQuantity / POPULATION_DIVISOR),
            maxQuantity: Math.ceil(offer.maxQuantity / POPULATION_DIVISOR),
          })),
        },
      ]),
    ),
  };

/** Garde, des tables par cité de la configuration, les entrées des quatre cités du scénario. */
const ofScenario = <T>(byCity: Record<string, T>): Record<string, T> =>
  Object.fromEntries(
    Object.entries(byCity).filter(([id]) => (FOUR_SLUGS as readonly string[]).includes(id)),
  );

/**
 * Route dont le banc des quatre cités relève le risque de perte (#1244). À la graine du banc (`WORLD_SEED`), ses voyages
 * des jours mesurés, aux risques de la configuration, ne perdent aucune cargaison : le plancher de couverture après une
 * perte (`LOSS_GRACE_COVERAGE_BPS`) n'y serait jamais éprouvé. Relevé de 12 à 204 points de base, le risque d'Elaia à
 * Kallistè fait perdre le seul voyage de rang 815, tiré à 178 sur 10 000 depuis que la graine du tirage est dérivée par
 * HMAC (#1107), le 34e jour ; les autres voyages chargés de la route tirent 233 ou plus. Jusqu'à #1150, 55 points y
 * perdaient le voyage de rang 902 (tiré à 52) : les esquives et le réinvestissement du banc ont changé le rang des
 * voyages, et aucun voyage de la route ne tire plus sous 178. Avant #1107, le risque d'Elaia à Halos, doublé (24 à
 * 48), faisait perdre le voyage de rang 523, tiré à 46 ; il tire désormais 927. C'est un choix du banc, qui ne touche
 * pas la configuration du jeu ; il suit le rang des voyages et leur tirage, que le calibrage ou la dérivation peuvent
 * changer.
 */
export const LOSS_TRIAL = { cities: ['elaia', 'kalliste'], lossRiskBps: 204 } as const;

/**
 * Événements du banc des événements (#1310, 5.5) : une bonne année et une caravane, que le calendrier du jeu, tiré sur le
 * jour de jeu absolu, ne place plus sur les jours mesurés du banc des quatre cités depuis #1188. Chaque modèle survient à
 * peu près un jour sur quatre, de quoi en voir plusieurs en 40 jours sur la graine du banc, avec les durées et les
 * ampleurs de la configuration. La caravane demande l'huile ou le vin, que les cités du banc produisent ou font porter.
 * Un paramètre du banc : les probabilités du jeu restent celles de `packages/config`.
 */
export const EVENTS_TRIAL = ((): WorldEvents => {
  const rules = config.worldEvents;
  const [goodYear, caravan] = [rules?.models.good_year, rules?.models.caravan];
  if (!rules || !goodYear || !caravan) throw new Error('Configuration has no good year or caravan');
  return {
    planningLeadDays: rules.planningLeadDays,
    models: {
      good_year: { ...goodYear, probabilityBps: 2_500 },
      caravan: { ...caravan, probabilityBps: 2_500, goodIds: ['olive_oil', 'wine'] },
    },
  };
})();

/**
 * Configuration jouée : celle du banc, à la population près de chaque cité, à la dotation et aux prix des logements
 * du scénario. Salaires, marché du travail, transport, événements et grâces sont ceux de la configuration (#668).
 * Depuis #706, la configuration initiale compte douze cités : le banc n'en joue que quatre et retire les huit autres
 * (cités, salaires, droits de port, parc de logements, et depuis #707 leurs routes) jusqu'au banc à douze cités
 * (« P10 ») ; leurs mesures et leurs bornes sont celles d'avant : ses routes sont les six qui relient ces quatre cités.
 */
const fourConfig = {
  ...config,
  staff: { ...config.staff, dailyWageOboles: ofScenario(config.staff.dailyWageOboles) },
  ships: {
    ...config.ships,
    routes: config.ships.routes
      .filter(({ cities }) => cities.every((id) => (FOUR_SLUGS as readonly string[]).includes(id)))
      .map((route) =>
        LOSS_TRIAL.cities.every((id) => route.cities.includes(id))
          ? { ...route, lossRiskBps: LOSS_TRIAL.lossRiskBps }
          : route,
      ),
    portDues: {
      ...config.ships.portDues,
      cityCoefficientBps: ofScenario(config.ships.portDues.cityCoefficientBps),
    },
  },
  starting: { ...config.starting, grantOboles: GRANT_OBOLES },
  games: benchGames(config.games),
  merchants: benchMerchants(config.merchants),
  npcHouses: ofScenario(benchNpcHouses(config.npcHouses)),
  properties: {
    ...config.properties,
    countsByCity: ofScenario(config.properties.countsByCity),
    sizes: config.properties.sizes.map((size) => ({
      ...size,
      purchasePriceOboles: size.purchasePriceOboles / HOUSING.priceDivisor,
      renovation: {
        oboles: size.renovation.oboles / HOUSING.priceDivisor,
        goods: [{ goodId: 'wheat', quantity: HOUSING.renovationWheat[size.id] ?? 0 }],
      },
    })),
  },
  cities: config.cities
    .filter((city) => (FOUR_SLUGS as readonly string[]).includes(city.id))
    .map((city) => ({
      ...city,
      population: Object.fromEntries(
        Object.entries(city.population).map(([id, count]) => [
          id,
          Math.round(count / POPULATION_DIVISOR),
        ]),
      ),
    })),
};

/** Maisons d'un rôle : leur nombre, puis leurs sites dans l'ordre d'acquisition. */
const role = (name: string, count: number, ...sites: string[]): Role => ({ name, count, sites });
/**
 * Maisons scriptées de chaque cité, selon son terroir : le premier site est celui de la fondation (la recette de
 * départ de la cité), les autres suivent dans l'ordre d'acquisition. Les ateliers sont admis partout, les productions
 * primaires seulement dans le terroir de la cité. Kallistè et Elaia produisent pour elles et pour Ampélos et Halos, que
 * les armateurs ravitaillent : de 104 à 121 % de la demande de blé des PNJ, des moulins et des armateurs, deux moulins
 * pour le pain (512 par jour, un peu sous la demande), un pressoir et, à Kallistè, cinq chais pour l'huile et le vin,
 * rares. Ampélos, Halos et Kallistè (deux sites, #714) pêchent leur poisson ; Elaia et Halos raffinent le sel, que
 * Kallistè n'a plus à son terroir. Chaque maison confie ses récoltes à un
 * intendant (`balance/steward.ts`). Nombres choisis à la main : une communauté plausible, pas une stratégie optimale.
 */
const FOUR_SETTLEMENTS: Record<string, Role[]> = {
  kalliste: [
    role('meunier-boulanger', 1, 'grow_wheat', 'mill_flour', 'mill_flour', 'bake_bread'),
    role('boulanger', 1, 'grow_wheat', 'bake_bread', 'bake_bread', 'bake_bread'),
    role('charbonnier-bûcheron', 1, 'grow_wheat', 'burn_charcoal', 'burn_charcoal', 'fell_wood'),
    role('arboriculteur', 1, 'grow_wheat', 'grow_olives', 'grow_olives', 'grow_grapes'),
    role('presseur-caviste', 1, 'grow_wheat', 'press_oil', 'ferment_wine', 'ferment_wine'),
    role('pêcheur', 1, 'grow_wheat', 'catch_fish', 'catch_fish', 'ferment_wine'),
    role('potier', 1, 'grow_wheat', 'throw_amphorae', 'dig_clay', 'ferment_wine'),
    role('fermier-caviste', 1, 'grow_wheat', 'ferment_wine'),
  ],
  elaia: [
    role('meunier-boulanger', 1, 'grow_wheat', 'mill_flour', 'mill_flour', 'bake_bread'),
    role('boulanger', 1, 'grow_wheat', 'bake_bread', 'bake_bread', 'bake_bread'),
    role('charbonnier-bûcheron', 1, 'grow_wheat', 'burn_charcoal', 'burn_charcoal', 'fell_wood'),
    role('oléiculteur', 1, 'grow_wheat', 'grow_olives', 'grow_olives', 'press_oil'),
    role('saunier', 1, 'grow_wheat', 'rake_salt'),
    role('fermier', 2, 'grow_wheat'),
  ],
  ampelos: [role('pêcheur', 1, 'grow_grapes', 'catch_fish', 'catch_fish')],
  halos: [
    role('pêcheur', 1, 'catch_fish', 'catch_fish'),
    role('pêcheur-saunier', 1, 'catch_fish', 'rake_salt'),
  ],
};

/**
 * Armateurs (#283) : des maisons de la cité qu'elles ravitaillent, qui y naissent avec son site de départ, arment
 * chacune un caboteur et font la navette avec leur cité source. Vers leur cité, elles portent ce qu'elle ne produit pas ;
 * vers la source, ce que leur cité produit pour elle (le poisson d'Halos pour Elaia). Trois caboteurs pour chaque cité
 * importatrice, qui en demande près de 900 unités par jour, à quatre ou huit heures de mer ; quatre pour Halos à douze cités, à neuf
 * heures d'Elaia : ses trois navires, qui font le trajet en 24 ou 25 heures, arrivent par grappes et ne portent que
 * 860 des 900 unités (soute de 300), de sorte que son blé tombait à zéro quelques heures avant chaque grappe, et sa
 * couverture sous 98 % au vingt-deuxième jour du banc à douze cités (#1058) ; un pour le vin d'Elaia et d'Halos ; un pour le sel d'Halos vers Ampélos (#714), celui d'Elaia vers Kallistè portant le sel au retour du vin (#1058).
 */
export interface CarrierSpec {
  home: Slug;
  source: Slug;
  /** Escale entre les deux, sans route directe (#712) : l'armateur n'y vend ni n'achète rien. */
  via?: Slug;
  count: number;
  toHome: string[];
  toSource: string[];
}
const FOUR_CARRIERS: CarrierSpec[] = [
  {
    home: 'ampelos',
    source: 'kalliste',
    count: 3,
    toHome: ['wheat', 'bread', 'olive_oil', 'wine'],
    toSource: [],
  },
  {
    home: 'halos',
    source: 'elaia',
    count: 3,
    toHome: ['wheat', 'bread', 'olive_oil'],
    toSource: ['fish'],
  },
  { home: 'elaia', source: 'kalliste', count: 1, toHome: ['wine'], toSource: ['salt'] },
  { home: 'halos', source: 'kalliste', count: 1, toHome: ['wine'], toSource: [] },
  { home: 'ampelos', source: 'halos', count: 1, toHome: ['salt'], toSource: [] },
];
export const CARRIER: Role = { name: 'armateur', count: 1, sites: [] };

/**
 * Scénario des douze cités (#712) : la configuration initiale entière, ses vingt-trois routes (#707) et la population de
 * chaque cité divisée par huit, comme celle des quatre premières, qui gardent leurs maisons et leurs armateurs. Dikaia
 * fait le blé, le pain et le vin de Delphis, Gamelia ceux d'Emporion, Phrourion ceux de Myrrhinè et de Chalkeia, comme
 * Elaia pour Halos : deux moulins pour deux cités (512 pains par jour pour 518), quatre pour trois (960 pour 777, cinq
 * fours), 131 % de la demande de blé.
 * Le boulanger cuit son charbon et le garde : vendu, le surplus d'une charbonnière ferait tomber le prix du charbon du
 * monde, et la marge de la filière sous sa borne (#285). Delphis, Emporion, Myrrhinè et Chalkeia pressent l'huile, pêchent
 * ou raffinent le sel de leurs voisines ; Agrotera fait son pain. Depuis #717, la saline PNJ de secours raffine le sel
 * d'Emporion, qu'aucune de ses maisons ne raffine plus. Une maison de plus pêche à Ampélos, une autre coupe le
 * bois et tire l'argile de Gamelia à Halos.
 */
const TWELVE_SETTLEMENTS: Record<string, Role[]> = {
  ...FOUR_SETTLEMENTS,
  ampelos: [role('pêcheur', 2, 'grow_grapes', 'catch_fish', 'catch_fish')],
  halos: [
    ...(FOUR_SETTLEMENTS['halos'] ?? []),
    role('bûcheron-argilier', 1, 'catch_fish', 'fell_wood', 'fell_wood', 'dig_clay'),
  ],
  dikaia: [
    role('meunier', 2, 'grow_wheat', 'mill_flour'),
    role('boulanger', 1, 'grow_wheat', 'burn_charcoal', 'bake_bread', 'bake_bread'),
    role('boulanger-potier', 1, 'grow_wheat', 'burn_charcoal', 'bake_bread', 'throw_amphorae'),
    role('bûcheron-argilier', 1, 'grow_wheat', 'fell_wood', 'fell_wood', 'dig_clay'),
    role('caviste', 1, 'grow_wheat', 'ferment_wine', 'ferment_wine', 'ferment_wine'),
    role('fermier', 2, 'grow_wheat'),
  ],
  delphis: [
    role('oléiculteur', 1, 'grow_olives', 'grow_olives', 'press_oil', 'press_oil'),
    role('vigneron', 1, 'grow_olives', 'grow_grapes'),
  ],
  gamelia: [
    role('meunier', 2, 'grow_wheat', 'mill_flour'),
    role('boulanger', 1, 'grow_wheat', 'burn_charcoal', 'bake_bread', 'bake_bread'),
    role('boulanger-potier', 1, 'grow_wheat', 'burn_charcoal', 'bake_bread', 'throw_amphorae'),
    role('vigneron-caviste', 1, 'grow_wheat', 'grow_grapes', 'ferment_wine', 'ferment_wine'),
    role('oléiculteur', 1, 'grow_wheat', 'grow_olives', 'press_oil'),
    role('fermier', 2, 'grow_wheat'),
  ],
  // Aucune maison scriptée ne raffine le sel d'Emporion (#717) : la maison PNJ de secours le tient, pour Emporion et
  // pour Gamelia, où un armateur le porte.
  emporion: [role('pêcheur', 1, 'catch_fish', 'catch_fish')],
  phrourion: [
    role('meunier', 4, 'grow_wheat', 'mill_flour'),
    role('boulanger', 2, 'grow_wheat', 'burn_charcoal', 'bake_bread', 'bake_bread'),
    role('boulanger-potier', 1, 'grow_wheat', 'burn_charcoal', 'bake_bread', 'throw_amphorae'),
    role('caviste', 2, 'grow_wheat', 'ferment_wine', 'ferment_wine', 'ferment_wine'),
    role('bûcheron-argilier', 2, 'grow_wheat', 'fell_wood', 'fell_wood', 'dig_clay'),
    role('fermier', 2, 'grow_wheat'),
  ],
  myrrhine: [role('pêcheur', 2, 'grow_grapes', 'catch_fish', 'catch_fish')],
  chalkeia: [
    role('saunier-oléiculteur', 1, 'fell_wood', 'rake_salt', 'grow_olives', 'press_oil'),
    role('oléiculteur', 1, 'fell_wood', 'grow_olives', 'grow_olives', 'press_oil'),
  ],
  agrotera: [
    role('meunier', 1, 'fell_wood', 'grow_wheat', 'mill_flour'),
    role('boulanger', 1, 'fell_wood', 'burn_charcoal', 'bake_bread', 'bake_bread'),
    role('fermier', 1, 'fell_wood', 'grow_wheat', 'grow_wheat', 'grow_olives'),
    role('oléiculteur', 1, 'fell_wood', 'grow_wheat', 'grow_olives', 'press_oil'),
  ],
};
/**
 * Armateurs des douze cités (#712), en plus de ceux des quatre : trois caboteurs pour chaque cité ravitaillée en blé et
 * en pain, quatre pour Chalkeia, qu'aucune cité à blé ne borde, par une escale à Myrrhinè (4.6), un pour le reste. Un
 * relais porte pour une autre cité ce qu'un second armateur y apporte (le sel d'Elaia pour Dikaia, par Delphis) : la
 * demande de la cité de relais compte celle de la cité servie (`run.ts`).
 */
/** Navires de Halos à douze cités : un quatrième, voir `CarrierSpec` (#1058). */
const HALOS_SHIPS = 4;
const TWELVE_CARRIERS: CarrierSpec[] = [
  ...FOUR_CARRIERS.map((spec) =>
    spec.home === 'halos' && spec.source === 'elaia' ? { ...spec, count: HALOS_SHIPS } : spec,
  ),
  {
    home: 'delphis',
    source: 'dikaia',
    count: 3,
    toHome: ['wheat', 'bread', 'wine', 'fish'],
    toSource: ['olive_oil', 'grapes', 'salt'],
  },
  { home: 'dikaia', source: 'ampelos', count: 1, toHome: ['fish'], toSource: [] },
  { home: 'delphis', source: 'elaia', count: 1, toHome: ['salt'], toSource: [] },
  {
    home: 'emporion',
    source: 'gamelia',
    count: 3,
    toHome: ['wheat', 'bread', 'wine', 'olive_oil'],
    toSource: ['fish', 'salt'],
  },
  { home: 'gamelia', source: 'halos', count: 1, toHome: ['wood', 'clay'], toSource: [] },
  {
    home: 'myrrhine',
    source: 'phrourion',
    count: 3,
    toHome: ['wheat', 'bread', 'wine', 'salt', 'olive_oil'],
    toSource: ['fish', 'grapes'],
  },
  {
    home: 'chalkeia',
    source: 'phrourion',
    via: 'myrrhine',
    count: 4,
    toHome: ['wheat', 'bread', 'wine', 'fish'],
    toSource: ['salt', 'olive_oil'],
  },
  {
    home: 'agrotera',
    source: 'phrourion',
    count: 1,
    toHome: ['wine', 'fish', 'salt'],
    toSource: [],
  },
];
const twelveConfig = {
  ...fourConfig,
  npcHouses: benchNpcHouses(config.npcHouses),
  staff: config.staff,
  ships: config.ships,
  properties: { ...fourConfig.properties, countsByCity: config.properties.countsByCity },
  cities: config.cities.map((city) => ({
    ...city,
    population: Object.fromEntries(
      Object.entries(city.population).map(([id, count]) => [
        id,
        Math.round(count / POPULATION_DIVISOR),
      ]),
    ),
  })),
};

/**
 * Cités qu'une ligne d'armateurs relie à `slug`, ses deux bouts et son escale (#764) : celles qu'une cargaison perdue au
 * départ de `slug` laisse manquer, ses armateurs se disputant ce que `slug` leur vend.
 */
export const linkedCities = (carriers: readonly CarrierSpec[], slug: Slug) => [
  ...new Set(
    carriers.flatMap((spec) =>
      spec.home === slug || spec.source === slug
        ? [spec.home, spec.source, ...(spec.via ? [spec.via] : [])].filter((each) => each !== slug)
        : [],
    ),
  ),
];

/** Filière de secours qu'aucune maison scriptée ne tient dans sa cité : sa maison PNJ la tient jusqu'au bout (#717). */
export interface NpcHeld {
  slug: Slug;
  chainId: string;
}

/**
 * Un scénario du banc : ses cités, leurs maisons, ses armateurs, sa configuration, les filières que tiennent ses
 * maisons PNJ (`npcHeld` ; toutes les autres doivent s'être retirées pendant la mise en route), et les durées
 * maximales, en minutes, du banc et du test du simulateur (`simulate.bench.ts`), et la marge de stock des armateurs
 * (`stockMarginDays`, #1244) vers les cités que le banc protège d'une perte en mer.
 */
export const SCENARIOS = {
  four: {
    name: 'quatre cités',
    slugs: FOUR_SLUGS as readonly Slug[],
    settlements: FOUR_SETTLEMENTS,
    carriers: FOUR_CARRIERS,
    config: fourConfig,
    npcHeld: [] as readonly NpcHeld[],
    stockMarginDays: { halos: 1 } as Readonly<Partial<Record<Slug, number>>>,
    maxMinutes: 15,
    simulatorMinutes: 10,
  },
  twelve: {
    name: 'douze cités',
    slugs: config.cities.map((city) => city.id) as readonly Slug[],
    settlements: TWELVE_SETTLEMENTS,
    carriers: TWELVE_CARRIERS,
    config: twelveConfig,
    npcHeld: [{ slug: 'emporion', chainId: 'salt' }] as readonly NpcHeld[],
    stockMarginDays: { halos: 1, chalkeia: 1 } as Readonly<Partial<Record<Slug, number>>>,
    maxMinutes: 45,
    simulatorMinutes: 30,
  },
};
/** Scénario joué : celui des quatre cités, sauf `BALANCE_SCENARIO=twelve` (banc de nuit). */
export const SCENARIO =
  process.env['BALANCE_SCENARIO'] === 'twelve' ? SCENARIOS.twelve : SCENARIOS.four;
export const SLUGS = SCENARIO.slugs;
export const SETTLEMENTS = SCENARIO.settlements;
export const CARRIERS = SCENARIO.carriers;
export const NPC_HELD = SCENARIO.npcHeld;
/**
 * Jours de demande de plus que les armateurs visent à l'arrivée, dans les cités que leur éloignement expose le plus à une
 * cargaison perdue : Halos, au bout de la route la plus longue des quatre cités, et Chalkeia, desservie par un relais (#1244).
 */
export const STOCK_MARGIN_DAYS = SCENARIO.stockMarginDays;
export const worldConfig = SCENARIO.config;
/** Configuration du banc des événements (#1310) : celle des quatre cités, avec les événements d'`EVENTS_TRIAL`. */
export const eventsConfig = { ...SCENARIOS.four.config, worldEvents: EVENTS_TRIAL };

/** Une cité du banc et ses maisons scriptées. */
export interface Settlement {
  city: City;
  houses: Seller[];
}

/**
 * Étapes des ticks du banc : le parc de logements des cités (4.5), la demande des PNJ, l'arrivée des voyages (4.6),
 * puis le règlement des prêts maritimes à l'arrivée (5.4, #764).
 */
export const WORLD_STEPS = [cityProperties, npcDemand, voyageArrivals, bottomryArrivals];
