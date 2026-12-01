import { merchantPostedPrice, type MerchantOfferRules, type MerchantSide } from './merchants';

/**
 * Contre-offre aux marchands PNJ (docs/specs/08-ia.md, 8.1 et 8.2 ; 05-economie.md, 5.5 ; #745). Calculs purs, en
 * entiers : le prix de réserve et la marge de concession sont calculés ici, hors de tout modèle de langage, depuis le
 * prix affiché, la Timè de la maison, sa mémoire avec ce marchand et les bornes de la configuration.
 */

/** Règles de négociation de la configuration (`merchants.negotiation`). */
export interface MerchantNegotiationRules {
  roundsPerDay: number;
  baseConcessionBps: number;
  honorConcessionBpsPer1000: number;
  abandonPenaltyBps: number;
  maxConcessionBps: number;
}

export interface MerchantTermsInput {
  side: MerchantSide;
  postedPriceOboles: number;
  /**
   * Prix le plus favorable à la maison que la configuration en vigueur admet pour cette offre : le prix affiché à
   * l'écart le plus haut d'un marchand qui achète, le plus bas d'un marchand qui vend (`merchantPriceLimit`) ;
   * `undefined` si la configuration ne décrit plus cette offre : le marchand ne concède rien.
   */
  limitPriceOboles: number | undefined;
  /** Timè de la maison. */
  honor: number;
  /** Négociations abandonnées avec ce marchand dont il se souvient. */
  abandons: number;
  rules: MerchantNegotiationRules;
}

export interface MerchantTerms {
  side: MerchantSide;
  postedPriceOboles: number;
  concessionBps: number;
  /** Prix le plus favorable à la maison que le marchand accepte : jamais en deçà du prix affiché pour elle. */
  reserveOboles: number;
  roundsPerDay: number;
}

const BPS = 10_000n;
const checkCount = (value: number, what: string) => {
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError(`Invalid ${what} ${value}`);
};

/**
 * Marge de concession, en points de base du prix affiché : la concession de départ, plus celle de la Timè (arrondie
 * vers le bas, une Timè négative en retire), moins la pénalité de chaque abandon retenu, entre zéro et la plus haute.
 * Croissante avec la Timè, décroissante avec les abandons.
 */
export function merchantConcessionBps(
  rules: MerchantNegotiationRules,
  honor: number,
  abandons: number,
): number {
  if (!Number.isSafeInteger(honor)) throw new RangeError(`Invalid honor ${honor}`);
  checkCount(abandons, 'abandon count');
  const raw =
    BigInt(rules.baseConcessionBps) +
    floorDiv(BigInt(honor) * BigInt(rules.honorConcessionBpsPer1000), 1_000n) -
    BigInt(abandons) * BigInt(rules.abandonPenaltyBps);
  const max = BigInt(rules.maxConcessionBps);
  return Number(raw < 0n ? 0n : raw > max ? max : raw);
}

function floorDiv(a: bigint, b: bigint): bigint {
  const q = a / b;
  return a % b !== 0n && a < 0n !== b < 0n ? q - 1n : q;
}

/**
 * Prix le plus favorable à la maison que la configuration admet pour une offre : le prix affiché que la planification
 * tirerait à l'écart le plus haut d'un marchand qui achète, au plus bas d'un marchand qui vend, avec son arrondi contre
 * la monnaie. Une contre-offre acceptée ne le dépasse jamais : elle n'ouvre aucun écart que la configuration ne permette
 * déjà au prix affiché. `undefined` sans règle d'offre ou sans prix de référence, ou s'il tombe sous une obole.
 */
export function merchantPriceLimit(
  rule: Pick<MerchantOfferRules, 'minPriceBps' | 'maxPriceBps'> | undefined,
  referencePriceOboles: number | undefined,
  side: MerchantSide,
): number | undefined {
  if (!rule || referencePriceOboles === undefined) return undefined;
  const bps = side === 'buy' ? rule.maxPriceBps : rule.minPriceBps;
  const price = merchantPostedPrice(referencePriceOboles, bps, side);
  return price > 0 ? price : undefined;
}

/**
 * Conditions d'un marchand envers une maison pour une offre. Le marchand qui achète paie au plus le prix affiché
 * relevé de sa concession, arrondi à l'obole inférieure ; celui qui vend accepte au moins le prix affiché abaissé de
 * sa concession, arrondi à l'obole supérieure : contre la monnaie dans les deux cas. La réserve est ensuite tenue entre
 * le prix affiché et la limite de la configuration ; elle ne franchit jamais le prix affiché dans le mauvais sens, et
 * reste au prix affiché si la limite a changé de côté.
 */
export function merchantTerms(input: MerchantTermsInput): MerchantTerms {
  const { side, postedPriceOboles: posted, limitPriceOboles: limit, rules } = input;
  if (!Number.isSafeInteger(posted) || posted <= 0)
    throw new RangeError(`Invalid posted price ${posted}`);
  if (limit !== undefined && (!Number.isSafeInteger(limit) || limit <= 0))
    throw new RangeError(`Invalid price limit ${limit}`);
  const concessionBps = merchantConcessionBps(rules, input.honor, input.abandons);
  const exact =
    BigInt(posted) * (side === 'buy' ? BPS + BigInt(concessionBps) : BPS - BigInt(concessionBps));
  const conceded = Number(side === 'buy' ? exact / BPS : (exact + BPS - 1n) / BPS);
  const bound = limit ?? posted;
  const reserveOboles =
    side === 'buy'
      ? Math.max(posted, Math.min(conceded, bound))
      : Math.min(posted, Math.max(conceded, bound));
  return {
    side,
    postedPriceOboles: posted,
    concessionBps,
    reserveOboles,
    roundsPerDay: rules.roundsPerDay,
  };
}

export type MerchantCounterOutcome =
  | { outcome: 'accepted' }
  /** Le prix suivant du marchand, ou `null` au dernier tour du jour : la négociation est close jusqu'au lendemain. */
  | { outcome: 'refused'; nextPriceOboles: number | null };

/**
 * Réponse du marchand à la contre-offre du tour `round` (compté de 1 dans le jour) : acceptée si elle tient dans sa
 * réserve (au plus la réserve d'un marchand qui achète, au moins celle d'un marchand qui vend) ; sinon, avant le
 * dernier tour, il répond par son prix suivant, qui va du prix affiché vers la réserve d'une fraction `round /
 * roundsPerDay` de la concession, arrondie contre la maison. Il n'atteint donc la réserve qu'en acceptant.
 */
export function merchantCounter(
  terms: MerchantTerms,
  round: number,
  priceOboles: number,
): MerchantCounterOutcome {
  if (!Number.isSafeInteger(round) || round < 1 || round > terms.roundsPerDay)
    throw new RangeError(`Invalid round ${round}`);
  if (!Number.isSafeInteger(priceOboles) || priceOboles <= 0)
    throw new RangeError(`Invalid price ${priceOboles}`);
  const { side, postedPriceOboles: posted, reserveOboles: reserve } = terms;
  if (side === 'buy' ? priceOboles <= reserve : priceOboles >= reserve)
    return { outcome: 'accepted' };
  if (round === terms.roundsPerDay) return { outcome: 'refused', nextPriceOboles: null };
  const step = (BigInt(Math.abs(reserve - posted)) * BigInt(round)) / BigInt(terms.roundsPerDay);
  const nextPriceOboles = side === 'buy' ? posted + Number(step) : posted - Number(step);
  return { outcome: 'refused', nextPriceOboles };
}
