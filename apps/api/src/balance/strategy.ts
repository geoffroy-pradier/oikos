import { dailyUpkeep } from '@oikos/sim';
import {
  backdate,
  cash,
  cashGoalOf,
  config,
  free,
  harvest,
  liquidationOrders,
  recipeOf,
  referenceOf,
  wageOf,
  worstLodging,
  type City,
  type House,
  type Reply,
  type Role,
} from './city';

/*
 * Constantes de la stratégie scriptée : des choix du banc, pas de l'équilibrage du jeu, qui reste
 * entièrement dans `packages/config`.
 */
/** Prix d'achat maximal des intrants, en multiple du prix de référence. */
const INPUT_BID = 1.5;
/** Prix demandé plancher, en multiple du prix de référence : une maison garde son stock plutôt que de le brader. */
const ASK_FLOOR = 0.7;
/** Pas quotidien du prix demandé, à la hausse comme à la baisse (1 %). */
const ASK_STEP = 0.01;
/** Part de la récolte à vendre dans la journée sous laquelle le prix demandé baisse. */
const SOLD_SHARE_PRODUCED = 0.9;
/** Même seuil pour un bien revendu (non produit), en part de ce qui était en vente. */
const SOLD_SHARE_RESOLD = 0.5;
/** Jours d'intrants gardés en stock, hors vente. */
const INPUT_DAYS_KEPT = 2;
/** Jours d'entretien de tous ses sites, et des salaires et de l'hébergement chez les PNJ (au pire prix) de tous leurs travailleurs, qu'une maison garde après l'acquisition d'un site. */
const UPKEEP_DAYS_KEPT = 3;
/** Mêmes dépenses, en jours, qu'une maison garde hors séquestre quand elle achète ses intrants. */
const UPKEEP_DAYS_BEFORE_BUYING = 2;
/** Prix du stock vendu pour lever un dû de liturgie, en multiple de la référence : sous `ASK_FLOOR`, il passe d'abord. */
const LIQUIDATION_PRICE = 0.6;
/** Part du produit d'une vente que la maison compte toucher, taxe de marché (au plus 10 %) déduite, avec une marge. */
const NET_OF_TAX = 0.85;

/** Entretien quotidien d'un site, en oboles, coefficient d'entretien compris (5.5). */
export const upkeepOf = (recipeId: string) =>
  dailyUpkeep(
    config.sites.upkeep.dailyOboles[recipeOf(recipeId).siteType] ?? 0,
    config.sites.upkeep.coefficientBps,
  );

/**
 * Maisons scriptées : un portefeuille de sites, acquis dans l'ordre dès que la trésorerie couvre le
 * site et `UPKEEP_DAYS_KEPT` jours d'entretien de tous ses sites. Le premier site est le champ de blé
 * de la fondation (un site ne change pas de type). Le négociant ne produit que son champ et revend ce
 * qu'il achète bon marché. Nombres de maisons choisis à la main pour que leur production couvre, à peu
 * près et un peu au-dessus, la demande de référence de la cité (#78) : une communauté plausible de 28
 * maisons, pas une stratégie optimale.
 */
export const ROLES: Role[] = [
  { name: 'meunier', count: 2, sites: ['grow_wheat', 'mill_flour', 'mill_flour', 'mill_flour'] },
  {
    name: 'meunier-boulanger',
    count: 1,
    sites: ['grow_wheat', 'mill_flour', 'mill_flour', 'bake_bread'],
  },
  { name: 'boulanger', count: 3, sites: ['grow_wheat', 'bake_bread', 'bake_bread', 'bake_bread'] },
  {
    name: 'boulanger-presseur',
    count: 1,
    sites: ['grow_wheat', 'bake_bread', 'press_oil', 'grow_olives'],
  },
  {
    name: 'charbonnier',
    count: 1,
    sites: ['grow_wheat', 'burn_charcoal', 'burn_charcoal', 'burn_charcoal'],
  },
  {
    name: 'charbonnier-bûcheron',
    count: 1,
    sites: ['grow_wheat', 'burn_charcoal', 'burn_charcoal', 'fell_wood'],
  },
  { name: 'bûcheron', count: 1, sites: ['grow_wheat', 'fell_wood', 'fell_wood', 'fell_wood'] },
  { name: 'pêcheur', count: 2, sites: ['grow_wheat', 'catch_fish', 'catch_fish', 'catch_fish'] },
  { name: 'saunier', count: 1, sites: ['grow_wheat', 'catch_fish', 'rake_salt', 'rake_salt'] },
  {
    name: 'oléiculteur',
    count: 4,
    sites: ['grow_wheat', 'grow_olives', 'grow_olives', 'press_oil'],
  },
  {
    name: 'vigneron',
    count: 6,
    sites: ['grow_wheat', 'grow_grapes', 'ferment_wine', 'ferment_wine'],
  },
  {
    name: 'caviste',
    count: 1,
    sites: ['grow_wheat', 'ferment_wine', 'ferment_wine', 'ferment_wine'],
  },
  {
    name: 'potier',
    count: 1,
    sites: ['grow_wheat', 'throw_amphorae', 'dig_clay', 'throw_amphorae'],
  },
  { name: 'tisserand', count: 1, sites: ['grow_wheat', 'shear_wool', 'shear_wool', 'weave_cloth'] },
  { name: 'tisserand-caviste', count: 1, sites: ['grow_wheat', 'weave_cloth', 'ferment_wine'] },
  {
    name: 'négociant',
    count: 1,
    sites: ['grow_wheat'],
    trader: { bid: 0.85, budgetShare: 8, reserveDays: UPKEEP_DAYS_BEFORE_BUYING },
  },
];

/** Maison scriptée qui tient ses prix demandés et ses mises en vente d'un jour à l'autre. */
export interface Seller extends House {
  /** Prix demandé par bien, en oboles (réel : seul l'arrondi part dans l'ordre). */
  asks: Map<string, number>;
  /** Quantités mises en vente la veille, par bien. */
  listed: Map<string, number>;
  /** Biens dont la vente est confiée à l'intendant de la maison (règles `sell`) : la maison ne les met pas en vente. */
  delegated?: ReadonlySet<string>;
  /** Biens gardés en stock, hors vente, pour une rénovation en préparation (`balance/housing.ts`). */
  kept?: ReadonlyMap<string, number>;
}
export const seller = (house: House): Seller => ({ ...house, asks: new Map(), listed: new Map() });

/**
 * Ordres ouverts de la maison, annulés, sauf les ventes de son intendant (`delegated`) : retirées chaque matin, elles
 * manqueraient au carnet jusqu'à ce qu'il les remette ; rend, par bien, ce qui a été vendu la veille.
 */
export async function cancelOpen(city: City, house: Seller) {
  const open = await city.db
    .selectFrom('game.orders')
    .select(['id', 'good_id', 'side', 'quantity', 'remaining'])
    .where('house_id', '=', house.houseId)
    .where('status', '=', 'open')
    .orderBy('seq')
    .execute();
  // Vendu la veille, par bien : ce qui a été mis en vente, moins ce qui reste ouvert.
  const listed = new Map(house.listed);
  const sold = new Map(house.listed);
  house.listed.clear();
  for (const order of open) {
    if (order.side === 'sell' && house.delegated?.has(order.good_id)) continue;
    if (order.side === 'sell' && !liquidationOrders.delete(order.id))
      sold.set(order.good_id, (sold.get(order.good_id) ?? 0) - Number(order.remaining));
    const cancelled = await city.send(house.user, 'market.cancelOrder', { orderId: order.id });
    if (!cancelled.ok) throw new Error(`market.cancelOrder: ${cancelled.error?.code}`);
  }
  return { listed, sold };
}

/**
 * Ordre de `n` unités, s'il y en a ; rend vrai s'il est placé. Seul un achat faute de trésorerie peut
 * être refusé : tout autre refus fait échouer le banc.
 */
export async function place(
  city: City,
  house: House,
  goodId: string,
  side: 'buy' | 'sell',
  price: number,
  n: number,
) {
  if (n <= 0) return false;
  const placed = await city.send(house.user, 'market.placeOrder', {
    cityId: city.cityId,
    goodId,
    side,
    price: Math.max(1, Math.round(price)),
    quantity: n,
  });
  assertAdmitted(placed, side === 'buy', 'market.placeOrder');
  return placed.ok;
}
/** Fait échouer le banc sur un refus, sauf un manque de trésorerie quand il est admis. */
export function assertAdmitted(reply: Reply, shortOfFundsAllowed: boolean, command: string) {
  if (!reply.ok && !(shortOfFundsAllowed && reply.error?.code === 'INSUFFICIENT_FUNDS'))
    throw new Error(`${command}: ${reply.error?.code}`);
}

/**
 * Ventes qui lèvent `short` oboles (#1093) : au prix `LIQUIDATION_PRICE` de la référence, taxe de marché comptée
 * (`NET_OF_TAX`), les biens hors de `useful` d'abord, puis la plus grande valeur en stock. `stocks` : quantité libre par
 * bien. Rend `[bien, prix, quantité]`, rien quand rien ne manque.
 */
export function liquidationPlan(
  stocks: ReadonlyMap<string, number>,
  useful: ReadonlySet<string>,
  short: number,
): [string, number, number][] {
  const order = [...stocks].sort(
    ([a, n], [b, m]) =>
      Number(useful.has(a)) - Number(useful.has(b)) || m * referenceOf(b) - n * referenceOf(a),
  );
  const plan: [string, number, number][] = [];
  for (const [goodId, available] of order) {
    if (short <= 0) break;
    const price = Math.max(1, Math.floor(referenceOf(goodId) * LIQUIDATION_PRICE));
    const quantity = Math.min(available, Math.ceil(short / (price * NET_OF_TAX)));
    if (quantity <= 0) continue;
    plan.push([goodId, price, quantity]);
    short -= quantity * price * NET_OF_TAX;
  }
  return plan;
}

/**
 * Vente de stock pour lever un dû de liturgie : tant que sa trésorerie, hors dû, n'atteint pas ce qu'elle doit garder
 * (`cashGoalOf`), la maison met en vente ce que `liquidationPlan` choisit. Rend la quantité mise en vente par bien.
 */
export async function liquidate(
  city: City,
  house: House,
  stocks: ReadonlyMap<string, number>,
  useful: ReadonlySet<string>,
) {
  const short = cashGoalOf(house.houseId) - (await cash(city, house.houseId));
  const listed = new Map<string, number>();
  for (const [goodId, price, quantity] of liquidationPlan(stocks, useful, short)) {
    const placed = await city.send(house.user, 'market.placeOrder', {
      cityId: city.cityId,
      goodId,
      side: 'sell',
      price,
      quantity,
    });
    assertAdmitted(placed, false, 'market.placeOrder');
    liquidationOrders.add(placed.data.orderId);
    listed.set(goodId, quantity);
  }
  return listed;
}

/**
 * Site suivant du portefeuille, s'il laisse `UPKEEP_DAYS_KEPT` jours d'entretien de tous les sites. Rend le
 * coût, d'après la configuration, du site acquis (0 sans acquisition).
 */
async function acquireNext(city: City, house: Seller, now: Date, perWorker: number) {
  const next = house.role.sites[house.sites.length];
  if (next) {
    const type = recipeOf(next).siteType;
    const cost = config.sites.acquisitionCostOboles[type] ?? 0;
    const reserve =
      UPKEEP_DAYS_KEPT *
      [...house.sites.map((site) => site.recipeId), next].reduce(
        (sum, id) => sum + upkeepOf(id) + recipeOf(id).workers * perWorker,
        0,
      );
    if ((await cash(city, house.houseId)) >= cost + reserve) {
      const acquired = await city.send(house.user, 'site.acquire', { recipeId: next });
      assertAdmitted(acquired, true, 'site.acquire');
      if (acquired.ok) {
        // Daté par la base de l'instant réel, le site est ramené à son instant de jeu : l'entretien est
        // dû dès la clôture suivante.
        await backdate(city, acquired.data.siteId, now);
        house.sites.push({ id: acquired.data.siteId, recipeId: next, createdAt: now, since: now });
        return cost;
      }
    }
  }
  return 0;
}

/** Biens que livrent les recettes des sites du monde de la ville. */
async function producedGoods(city: City) {
  const rows = await city.db
    .selectFrom('game.sites')
    .select('recipe_id')
    .distinct()
    .where('world_id', '=', city.worldId)
    .execute();
  return new Set(rows.flatMap((row) => recipeOf(row.recipe_id).outputs.map((out) => out.goodId)));
}

/**
 * Matinée d'une maison : récolte, ordres de la veille repris, site suivant, achats, prix ajustés, ventes.
 * Rend le coût, d'après la configuration, du site acquis ce matin (0 sans acquisition).
 */
export async function morning(city: City, house: Seller, now: Date) {
  await harvest(city, house, now);
  const { listed, sold } = await cancelOpen(city, house);
  // Acquisition d'abord : un achat d'intrants mettrait sous séquestre la monnaie du site suivant. Ce qu'un
  // travailleur coûte chaque jour : son salaire et, au pire, son hébergement chez les PNJ.
  const perWorker = wageOf(city) + worstLodging(city);
  const acquired = await acquireNext(city, house, now, perWorker);
  // Intrants : une journée de production, achetée au plus à `INPUT_BID` fois le prix de référence.
  const needs = new Map<string, number>();
  for (const site of house.sites) {
    const recipe = recipeOf(site.recipeId);
    for (const stack of recipe.inputs)
      needs.set(
        stack.goodId,
        (needs.get(stack.goodId) ?? 0) + stack.quantity * Math.floor(1440 / recipe.durationMinutes),
      );
  }
  // La monnaie sous séquestre ne paie pas l'entretien : une maison en garde `UPKEEP_DAYS_BEFORE_BUYING`
  // jours hors de ses achats.
  const reserve =
    UPKEEP_DAYS_BEFORE_BUYING *
    house.sites.reduce(
      (sum, site) => sum + upkeepOf(site.recipeId) + recipeOf(site.recipeId).workers * perWorker,
      0,
    );
  for (const [goodId, need] of needs) {
    const missing = need - (await free(city, house.houseId, goodId));
    const price = Math.max(1, Math.round(referenceOf(goodId) * INPUT_BID));
    const affordable = Math.floor(((await cash(city, house.houseId)) - reserve) / price);
    await place(city, house, goodId, 'buy', price, Math.min(missing, affordable));
  }
  const { trader } = house.role;
  if (trader) {
    // Le négociant achète ce qui se vend sous `trader.bid` du prix de référence : par bien, une part de sa trésorerie,
    // sans entamer sa réserve d'entretien, que la monnaie sous séquestre ne paierait pas (un site dont l'entretien n'est
    // pas payé s'arrête, 5.5) ; elle tient quel que soit le nombre de biens (#712). Il n'enchérit que sur les biens que
    // les sites du monde livrent : des offres qui ne se rempliraient jamais tiendraient sa trésorerie sous sa réserve
    // de dépenses, et il vendrait chaque matin comme une maison à court (le panier du banc à une cité baisserait).
    const upkeep = house.sites.reduce((sum, site) => sum + upkeepOf(site.recipeId), 0);
    const sold = await producedGoods(city);
    for (const good of config.goods.filter((each) => sold.has(each.id))) {
      const left = await cash(city, house.houseId);
      const budget = Math.min(
        Math.floor(left / trader.budgetShare),
        left - trader.reserveDays * upkeep,
      );
      const price = Math.floor(good.referencePriceOboles * trader.bid);
      if (price > 0) await place(city, house, good.id, 'buy', price, Math.floor(budget / price));
    }
  }
  const distressed = (await cash(city, house.houseId)) < reserve;
  // Désignée à court d'un dû (#1093) : elle reprend à son intendant les ventes qu'elle lui a confiées.
  const short = (await cash(city, house.houseId)) < cashGoalOf(house.houseId);
  if (short && house.delegated?.size) {
    const steward = await city.db
      .selectFrom('game.orders')
      .select('id')
      .where('house_id', '=', house.houseId)
      .where('status', '=', 'open')
      .where('side', '=', 'sell')
      .where('good_id', 'in', [...house.delegated])
      .execute();
    for (const order of steward)
      assertAdmitted(
        await city.send(house.user, 'market.cancelOrder', { orderId: order.id }),
        false,
        'market.cancelOrder',
      );
  }
  // Ventes : tout le stock libre, moins `INPUT_DAYS_KEPT` jours d'intrants, au prix demandé du jour.
  const stocks = await city.db
    .selectFrom('game.inventories')
    .select(['good_id', 'quantity', 'reserved'])
    .where('house_id', '=', house.houseId)
    .orderBy('good_id')
    .execute();
  // Maison désignée à court : d'abord le stock vendu pour son dû, ses intrants en dernier.
  const owned = stocks
    .filter((stock) => short || !house.delegated?.has(stock.good_id))
    .map((stock): [string, number] => [
      stock.good_id,
      Number(stock.quantity) - Number(stock.reserved) - (house.kept?.get(stock.good_id) ?? 0),
    ]);
  const forLiturgy = await liquidate(city, house, new Map(owned), new Set(needs.keys()));
  for (const stock of stocks) {
    if (house.delegated?.has(stock.good_id)) continue;
    const reference = referenceOf(stock.good_id);
    // Prix demandé : un pas de plus quand les ventes de la veille ont couvert sa récolte (le stock ne
    // grossit pas), un pas de moins quand elles n'en ont pas écoulé `SOLD_SHARE_PRODUCED` ; pour un bien
    // revendu, tout ce qui était en vente et `SOLD_SHARE_RESOLD`. Jamais sous `ASK_FLOOR`.
    const previous = house.asks.get(stock.good_id) ?? reference;
    const offered = listed.get(stock.good_id);
    const sales = sold.get(stock.good_id) ?? 0;
    const produced = house.produced.get(stock.good_id) ?? 0;
    const expected =
      produced > 0 ? SOLD_SHARE_PRODUCED * produced : SOLD_SHARE_RESOLD * (offered ?? 0);
    const ask =
      offered === undefined
        ? previous
        : sales >= (produced > 0 ? produced : offered)
          ? previous * (1 + ASK_STEP)
          : sales < expected
            ? previous * (1 - ASK_STEP)
            : previous;
    // À court de trésorerie, une maison vend au plancher pour payer son entretien.
    const price = distressed ? reference * ASK_FLOOR : Math.max(reference * ASK_FLOOR, ask);
    house.asks.set(stock.good_id, price);
    const quantity =
      Number(stock.quantity) -
      Number(stock.reserved) -
      INPUT_DAYS_KEPT * (needs.get(stock.good_id) ?? 0) -
      (house.kept?.get(stock.good_id) ?? 0) -
      (forLiturgy.get(stock.good_id) ?? 0);
    if (await place(city, house, stock.good_id, 'sell', price, quantity))
      house.listed.set(stock.good_id, quantity);
  }
  return acquired;
}
