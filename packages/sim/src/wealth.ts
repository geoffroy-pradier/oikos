/**
 * Fortune d'une maison et inégalité des fortunes (docs/specs/04-systemes-gestion.md, 4.1 ; 05-economie.md, 5.5) :
 * fonctions pures, en entiers. La base calcule la même fortune (`game.house_wealth`) ; un test d'intégration
 * vérifie qu'elles s'accordent sur les mêmes données.
 */
import type { Fraction } from './price-index';

/**
 * Un stock de la maison, part réservée par les ventes en attente comprise, ou la cargaison d'un voyage en mer (#719) :
 * quantité, et prix de référence du bien dans la configuration en vigueur, quelle que soit la cité (#1093).
 */
export interface WealthStock {
  quantity: bigint;
  /**
   * Prix de référence du bien dans la configuration en vigueur (5.3), `null` s'il n'est pas au catalogue. Jamais le
   * prix observé d'un marché, qu'un seul échange d'une unité suffit à fixer.
   */
  unitPrice: bigint | null;
}

export interface HouseWealthInput {
  /** Solde du compte de trésorerie, en oboles. */
  treasury: bigint;
  /** Solde du compte de séquestre, en oboles (nul sans compte). */
  escrow: bigint;
  stocks: readonly WealthStock[];
  /**
   * Reste dû des prêts de la maison (#724), principal et intérêts, en oboles ; nul sans prêt. Il se déduit de la
   * fortune, qui peut alors être négative.
   */
  debt?: bigint;
  /**
   * Coffre de la banque de la maison (#726), net des dépôts qu'elle doit (#727), en oboles ; nul sans banque. La
   * monnaie du coffre reste à la maison qui l'a versée, moins ce qu'elle doit à ses déposants : il peut être négatif.
   */
  vault?: bigint;
  /** Dépôts de la maison dans les banques (#727), intérêts compris, en oboles : une créance, comptée dans sa fortune. */
  deposits?: bigint;
  /**
   * Reste dû des prêts que la banque de la maison a consentis (#728), intérêts compris, en oboles ; nul sans banque. Une
   * créance : un prêt de banque compte une fois de chaque côté, en `debt` pour l'emprunteur.
   */
  lent?: bigint;
}

export interface HouseWealth {
  treasury: bigint;
  escrow: bigint;
  /** Valeur des stocks qui ont un prix de référence. */
  stockValue: bigint;
  /** Nombre de stocks non vides sans prix de référence, que la valeur ignore. */
  unpricedStocks: number;
  /** Reste dû des prêts de la maison. */
  debt: bigint;
  /** Coffre de sa banque, net des dépôts qu'elle doit. */
  vault: bigint;
  /** Ses dépôts dans les banques. */
  deposits: bigint;
  /** Reste dû des prêts de sa banque. */
  lent: bigint;
  /** Trésorerie, séquestre, valeur des stocks, coffre net, dépôts et prêts de sa banque, moins le reste dû. */
  wealth: bigint;
}

/**
 * Fortune d'une maison (4.1) : trésorerie, séquestre et stocks valorisés au prix de référence de la configuration en
 * vigueur (#1093), cargaisons en mer comprises (#719), coffre de sa banque net des dépôts qu'elle doit (#726, #727),
 * dépôts de la maison (#727) et reste dû des prêts de sa banque (#728), moins le reste dû de ses prêts (#724). Un dépôt
 * et un prêt de banque comptent une fois de chaque côté. Un stock vide ne compte pas ; un stock sans prix n'a pas de
 * valeur, aucun prix n'est inventé, et il est compté à part. Sites, navires et biens immobiliers n'y entrent pas.
 */
export function houseWealth({
  treasury,
  escrow,
  stocks,
  debt = 0n,
  vault = 0n,
  deposits = 0n,
  lent = 0n,
}: HouseWealthInput): HouseWealth {
  if (debt < 0n) throw new RangeError('debt must not be negative');
  if (deposits < 0n) throw new RangeError('deposits must not be negative');
  if (lent < 0n) throw new RangeError('lent must not be negative');
  let [stockValue, unpricedStocks] = [0n, 0];
  for (const { quantity, unitPrice } of stocks) {
    if (quantity <= 0n) continue;
    if (unitPrice === null) unpricedStocks += 1;
    else stockValue += quantity * unitPrice;
  }
  return {
    treasury,
    escrow,
    stockValue,
    unpricedStocks,
    debt,
    vault,
    deposits,
    lent,
    wealth: treasury + escrow + stockValue + vault + deposits + lent - debt,
  };
}

/**
 * Coefficient de Gini des fortunes, en fraction exacte : Σᵢ Σⱼ |xᵢ − xⱼ| ÷ (2 n Σ x), calculé sur les fortunes
 * triées, (2 Σ i·x₍ᵢ₎ − (n + 1) Σ x) ÷ (n Σ x). Une fortune négative (une dette, plus tard) compte pour zéro :
 * le coefficient reste entre 0 et (n − 1) ÷ n. `null` sans aucune fortune ; nul quand toutes sont nulles.
 */
export function giniFraction(wealths: readonly bigint[]): Fraction | null {
  const n = BigInt(wealths.length);
  if (n === 0n) return null;
  const sorted = wealths.map((w) => (w < 0n ? 0n : w)).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  let [total, weighted] = [0n, 0n];
  sorted.forEach((w, index) => {
    total += w;
    weighted += BigInt(index + 1) * w;
  });
  if (total === 0n) return [0n, 1n];
  return [2n * weighted - (n + 1n) * total, n * total];
}

/**
 * Coefficient de Gini en points de base (0 : fortunes égales ; vers 10 000 : une maison a tout), arrondi au
 * point le plus proche, le demi-point vers le haut. `null` sans aucune fortune.
 */
export function giniBps(wealths: readonly bigint[]): number | null {
  const gini = giniFraction(wealths);
  if (!gini) return null;
  const [numerator, denominator] = gini;
  return Number((20_000n * numerator + denominator) / (2n * denominator));
}

/** Une maison du classement : sa fortune, et si c'est une maison PNJ de secours. */
export interface RankedWealth {
  npc: boolean;
  wealth: bigint;
}

/**
 * Inégalité des fortunes d'un ensemble de maisons (un monde, une cité) : nombre de maisons comptées et Gini.
 * Les maisons PNJ de secours n'y entrent pas, comme dans tout classement de fortune.
 */
export function wealthInequality(houses: readonly RankedWealth[]): {
  houses: number;
  giniBps: number | null;
} {
  const counted = houses.filter((house) => !house.npc).map((house) => house.wealth);
  return { houses: counted.length, giniBps: giniBps(counted) };
}
