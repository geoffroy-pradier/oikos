/**
 * Contributions aux conflits, score des camps et tribut (docs/specs/06-cites-politique-communaute.md, 6.5 ;
 * 05-economie.md, 5.5 ; #742). Fonctions pures, en entiers : la base refait les mêmes comptes (migrations 1300 à 1320).
 */

/** Camp d'une cité dans un conflit, comme `CONFLICT_SIDES` de `@oikos/contracts`. */
export type ConflictCamp = 'declarer' | 'target';

/** Valeur d'une contribution, par part, en oboles. */
export interface ContributionValue {
  oboles: number;
  suppliesOboles: number;
  galleysOboles: number;
  valueOboles: number;
}

const safe = (value: number, name: string) => {
  if (!Number.isSafeInteger(value) || value < 0)
    throw new RangeError(`${name} must be a non-negative safe integer`);
  return value;
};

/**
 * Valeur d'une contribution : ses oboles, ses vivres au prix de référence de chaque bien et ses galères au prix d'achat
 * de leur classe, tels que la configuration en vigueur les fixe. Une valeur hors des entiers sûrs est refusée.
 */
export function contributionValue(input: {
  oboles: number;
  supplies: readonly { quantity: number; referencePriceOboles: number }[];
  galleys: readonly { purchaseCostOboles: number }[];
}): ContributionValue {
  const oboles = safe(input.oboles, 'oboles');
  const suppliesOboles = safe(
    input.supplies.reduce(
      (total, { quantity, referencePriceOboles }) =>
        total + safe(quantity, 'quantity') * safe(referencePriceOboles, 'referencePriceOboles'),
      0,
    ),
    'suppliesOboles',
  );
  const galleysOboles = safe(
    input.galleys.reduce(
      (total, { purchaseCostOboles }) => total + safe(purchaseCostOboles, 'purchaseCostOboles'),
      0,
    ),
    'galleysOboles',
  );
  const valueOboles = safe(oboles + suppliesOboles + galleysOboles, 'valueOboles');
  return { oboles, suppliesOboles, galleysOboles, valueOboles };
}

/** Score de chaque camp : la somme des valeurs des contributions de ses maisons. */
export function conflictScores(
  contributions: readonly { side: ConflictCamp; valueOboles: bigint }[],
): Record<ConflictCamp, bigint> {
  const scores = { declarer: 0n, target: 0n };
  for (const { side, valueOboles } of contributions) {
    if (valueOboles <= 0n) throw new RangeError('a contribution is worth something');
    scores[side] += valueOboles;
  }
  return scores;
}

/**
 * Vainqueur d'un conflit fini : au terme de ses jours (`expired`), le camp au plus fort score ; à égalité, aucun. Une
 * paix n'a pas de vainqueur.
 */
export function conflictWinner(
  outcome: 'peace' | 'expired',
  scores: Record<ConflictCamp, bigint>,
): ConflictCamp | null {
  if (outcome === 'peace' || scores.declarer === scores.target) return null;
  return scores.declarer > scores.target ? 'declarer' : 'target';
}

export interface Tribute {
  /** Ce que verse chaque cité vaincue, non nul, dans l'ordre des cités vaincues données. */
  paid: { cityId: string; oboles: number }[];
  /** Ce que reçoit chaque cité victorieuse, non nul, dans l'ordre des cités victorieuses données. */
  received: { cityId: string; oboles: number }[];
  totalOboles: number;
}

const byId = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Tribut : chaque cité vaincue verse `shareBps` de son trésor, à l'obole inférieure, jamais plus que son trésor ; le
 * total va à parts égales aux trésors des cités victorieuses, à l'obole inférieure, le reste à la première d'entre elles
 * par identifiant (ordre des chaînes, celui de la base pour des identifiants en minuscules). Rien n'est créé : le total
 * reçu est le total versé. Un trésor vide ne verse rien ; sans cité victorieuse, aucun tribut.
 */
export function conflictTribute(input: {
  losers: readonly { cityId: string; balance: bigint }[];
  winnerCityIds: readonly string[];
  shareBps: number;
}): Tribute {
  const { losers, winnerCityIds, shareBps } = input;
  if (!Number.isInteger(shareBps) || shareBps < 0 || shareBps > 10_000)
    throw new RangeError('shareBps must be an integer between 0 and 10 000');
  const cities = [...losers.map((loser) => loser.cityId), ...winnerCityIds];
  if (new Set(cities).size !== cities.length) throw new RangeError('each city once, in one camp');
  if (winnerCityIds.length === 0) return { paid: [], received: [], totalOboles: 0 };
  const paid = losers
    .map(({ cityId, balance }) => {
      if (balance < 0n) throw new RangeError('a city treasury is never negative');
      return { cityId, oboles: (balance * BigInt(shareBps)) / 10_000n };
    })
    .filter((share) => share.oboles > 0n);
  const total = paid.reduce((sum, share) => sum + share.oboles, 0n);
  if (total > BigInt(Number.MAX_SAFE_INTEGER)) throw new RangeError('tribute beyond safe integers');
  const count = BigInt(winnerCityIds.length);
  const each = total / count;
  const heir = [...winnerCityIds].sort(byId)[0];
  const received = winnerCityIds
    .map((cityId) => ({
      cityId,
      oboles: Number(each + (cityId === heir ? total - each * count : 0n)),
    }))
    .filter((share) => share.oboles > 0);
  return {
    paid: paid.map(({ cityId, oboles }) => ({ cityId, oboles: Number(oboles) })),
    received,
    totalOboles: Number(total),
  };
}

/**
 * Coefficient du droit de port d'un port qui a déclaré un embargo en cours à la cité de la maison (6.5, 5.6 ; #741,
 * #742) : majoré de `embargoBps`, arrondi au point supérieur, comme `game.city_rates` le calcule pour l'API ; la feuille
 * de départ l'annonce ainsi. Sans embargo, inchangé.
 */
export function embargoedPortDuesCoefficientBps(
  coefficientBps: number,
  embargoBps: number,
): number {
  safe(coefficientBps, 'coefficientBps');
  if (!Number.isInteger(embargoBps) || embargoBps < 0 || embargoBps > 10_000)
    throw new RangeError('embargoBps must be an integer between 0 and 10 000');
  return Math.ceil((coefficientBps * (10_000 + embargoBps)) / 10_000);
}
