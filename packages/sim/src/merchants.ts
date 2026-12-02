import { createRng } from './rng';

/**
 * Marchands PNJ en escale (docs/specs/08-ia.md, 8.1 ; 07-dieux-faveur-evenements.md, 7.4 ; 05-economie.md, 5.5 ;
 * #744). Calculs purs, en entiers : la planification d'un jour ne dépend que de sa graine, des modèles en vigueur,
 * des cités et des prix de référence.
 */

/** Sens d'une offre, vu du marchand : il achète aux maisons (`buy`) ou leur vend (`sell`). */
export type MerchantSide = 'buy' | 'sell';

export interface MerchantOfferRules {
  goodId: string;
  side: MerchantSide;
  minQuantity: number;
  maxQuantity: number;
  minPriceBps: number;
  maxPriceBps: number;
}

export interface MerchantModelRules {
  probabilityBps: number;
  minDays: number;
  maxDays: number;
  offers: readonly MerchantOfferRules[];
}

export interface MerchantPlanningInput {
  /** Graine du jour, celle des événements du monde (`eventDaySeed`). */
  daySeed: string;
  /** Jour de jeu où commencent les escales tirées. */
  startDay: number;
  models: Readonly<Record<string, MerchantModelRules | undefined>>;
  /** Cités du monde (identifiants courts de la configuration). L'ordre donné n'importe pas. */
  cities: readonly string[];
  /** Prix de référence en vigueur d'un bien ; `undefined` pour un bien inconnu, dont l'offre est écartée. */
  referencePrice: (goodId: string) => number | undefined;
}

export interface PlannedMerchantOffer {
  goodId: string;
  side: MerchantSide;
  quantity: number;
  priceOboles: number;
}

export interface PlannedMerchantVisit {
  model: string;
  cityId: string;
  startDay: number;
  /** Premier jour de jeu où le marchand est reparti. */
  endDay: number;
  offers: PlannedMerchantOffer[];
}

const BPS = 10_000n;
const byCodeUnit = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Prix affiché d'une offre : le prix de référence × l'écart ÷ 10 000, arrondi contre la monnaie en circulation.
 * Le marchand qui achète crée la monnaie qu'il paie : arrondi à l'obole inférieure, et nul s'il tombe sous une
 * obole (l'offre n'est pas faite). Celui qui vend détruit ce qu'il reçoit : arrondi à l'obole supérieure.
 */
export function merchantPostedPrice(
  referencePriceOboles: number,
  priceBps: number,
  side: MerchantSide,
): number {
  if (!Number.isSafeInteger(referencePriceOboles) || referencePriceOboles <= 0)
    throw new RangeError(`Invalid reference price ${referencePriceOboles}`);
  if (!Number.isSafeInteger(priceBps) || priceBps <= 0)
    throw new RangeError(`Invalid price gap ${priceBps}`);
  const exact = BigInt(referencePriceOboles) * BigInt(priceBps);
  const price = side === 'buy' ? exact / BPS : (exact + BPS - 1n) / BPS;
  if (price > BigInt(Number.MAX_SAFE_INTEGER)) throw new RangeError('Posted price overflows');
  return Number(price);
}

/**
 * Escales qui commencent au jour planifié. Chaque marchand tire de son propre générateur, initialisé par la graine
 * du jour, le préfixe `merchant` et son identifiant : ses tirages ne dépendent ni des événements du monde ni des
 * autres marchands. Il tire, dans cet ordre, s'il fait escale (un entier de [0, 9 999] sous sa probabilité), sa cité,
 * sa durée, puis, offre par offre dans l'ordre de la configuration, sa quantité et son écart de prix, chacun
 * uniforme entre ses bornes comprises. Une offre au prix nul ou d'un bien inconnu est écartée sans changer les autres
 * tirages ; une escale sans offre ne se fait pas. Au plus une escale par marchand et par jour.
 */
export function planMerchantVisits(input: MerchantPlanningInput): PlannedMerchantVisit[] {
  if (!Number.isSafeInteger(input.startDay)) throw new RangeError('Invalid start day');
  const cities = [...new Set(input.cities)].sort(byCodeUnit);
  if (cities.length === 0) return [];
  const visits: PlannedMerchantVisit[] = [];
  for (const model of Object.keys(input.models).sort(byCodeUnit)) {
    const rules = input.models[model];
    if (!rules || rules.probabilityBps <= 0) continue;
    const rng = createRng(`${input.daySeed}:merchant:${model}`);
    if (rng.int(0, 9_999) >= rules.probabilityBps) continue;
    const cityId = rng.pick(cities);
    const days = rng.int(rules.minDays, rules.maxDays);
    const offers: PlannedMerchantOffer[] = [];
    for (const offer of rules.offers) {
      const quantity = rng.int(offer.minQuantity, offer.maxQuantity);
      const priceBps = rng.int(offer.minPriceBps, offer.maxPriceBps);
      const reference = input.referencePrice(offer.goodId);
      if (reference === undefined) continue;
      const priceOboles = merchantPostedPrice(reference, priceBps, offer.side);
      if (priceOboles === 0) continue;
      offers.push({ goodId: offer.goodId, side: offer.side, quantity, priceOboles });
    }
    if (offers.length === 0) continue;
    visits.push({ model, cityId, startDay: input.startDay, endDay: input.startDay + days, offers });
  }
  return visits;
}

/** Un prix par unité d'un bien dans un sens : celui d'une offre, ou une borne de la configuration. */
export interface MerchantPrice {
  goodId: string;
  side: MerchantSide;
  priceOboles: number;
}

/**
 * Prix extrêmes que des modèles admettent pour chaque bien (#1151) : l'achat le plus cher, à l'écart d'achat le plus
 * haut, et la vente la moins chère, à l'écart de vente le plus bas, arrondis comme `merchantPostedPrice`. Ce sont aussi
 * les limites d'une contre-offre (#745) : aucune offre planifiée ni aucun marché convenu sous ces modèles ne les passe.
 * Un bien inconnu, ou un achat qui tomberait sous une obole, n'en a pas.
 */
export function merchantPriceBounds(
  models: Readonly<Record<string, MerchantModelRules | undefined>>,
  referencePrice: (goodId: string) => number | undefined,
): MerchantPrice[] {
  const bounds = new Map<string, MerchantPrice>();
  for (const rules of Object.values(models))
    for (const { goodId, side, minPriceBps, maxPriceBps } of rules?.offers ?? []) {
      const reference = referencePrice(goodId);
      if (reference === undefined) continue;
      const price = merchantPostedPrice(
        reference,
        side === 'buy' ? maxPriceBps : minPriceBps,
        side,
      );
      const key = `${side} ${goodId}`;
      const known = bounds.get(key)?.priceOboles;
      const beyond = known === undefined || (side === 'buy' ? price > known : price < known);
      if (price > 0 && beyond) bounds.set(key, { goodId, side, priceOboles: price });
    }
  return [...bounds.values()];
}

/**
 * Biens qu'une maison achèterait à un marchand moins cher qu'elle ne les revendrait à un autre, entre les prix de `a`
 * et ceux de `b` (#1151) : un achat de l'un au-dessus d'une vente de l'autre ferait sortir l'écart du robinet sans
 * production. À prix égal, rien ne sort. Triés, sans doublon.
 */
export function merchantPriceCrossings(
  a: readonly MerchantPrice[],
  b: readonly MerchantPrice[],
): string[] {
  const crossed = new Set<string>();
  const above = (buys: readonly MerchantPrice[], sells: readonly MerchantPrice[]) => {
    for (const buy of buys)
      for (const sell of sells)
        if (buy.side === 'buy' && sell.side === 'sell' && buy.goodId === sell.goodId)
          if (buy.priceOboles > sell.priceOboles) crossed.add(buy.goodId);
  };
  above(a, b);
  above(b, a);
  return [...crossed].sort(byCodeUnit);
}

/** Un marché conclu au prix affiché : son montant, les lignes de son écriture et son mouvement de stock. */
export interface MerchantTrade {
  oboles: number;
  /** Lignes de l'écriture `merchant.trade` : la trésorerie de la maison et le robinet ou le puits du marchand. */
  lines: [
    { account: 'treasury'; amount: number },
    { account: 'faucet_merchant_purchases' | 'sink_merchant_sales'; amount: number },
  ];
  /** Le bien sort du stock de la maison vers `merchant_export`, ou entre depuis `merchant_import`. */
  stock: { from: 'house' | 'merchant_import'; to: 'house' | 'merchant_export'; quantity: number };
}

/**
 * Marché au prix affiché (#744) : `quantity` unités d'une offre de sens `side`, au prix `priceOboles`, quand il en
 * reste `remaining`. Le marchand qui achète paie la maison depuis son robinet et emporte le bien hors de l'Archipel ;
 * celui qui vend reçoit le prix dans son puits et le bien entre au stock. Refusé au-delà du reste, ou si le montant
 * n'est pas un entier sûr.
 */
export function merchantTrade(
  side: MerchantSide,
  priceOboles: number,
  quantity: number,
  remaining: number,
): { ok: true; trade: MerchantTrade } | { ok: false; error: 'EXCEEDS_REMAINING' | 'OVERFLOW' } {
  for (const value of [priceOboles, quantity])
    if (!Number.isSafeInteger(value) || value <= 0) throw new RangeError(`Invalid amount ${value}`);
  if (!Number.isSafeInteger(remaining) || remaining < 0) throw new RangeError('Invalid remaining');
  if (quantity > remaining) return { ok: false, error: 'EXCEEDS_REMAINING' };
  const oboles = priceOboles * quantity;
  if (!Number.isSafeInteger(oboles)) return { ok: false, error: 'OVERFLOW' };
  const buying = side === 'buy';
  return {
    ok: true,
    trade: {
      oboles,
      lines: buying
        ? [
            { account: 'treasury', amount: oboles },
            { account: 'faucet_merchant_purchases', amount: -oboles },
          ]
        : [
            { account: 'treasury', amount: -oboles },
            { account: 'sink_merchant_sales', amount: oboles },
          ],
      stock: buying
        ? { from: 'house', to: 'merchant_export', quantity }
        : { from: 'merchant_import', to: 'house', quantity },
    },
  };
}
