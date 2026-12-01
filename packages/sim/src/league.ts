/**
 * Trésor d'une ligue dissoute (docs/specs/06-cites-politique-communaute.md, 6.5 ; #738) : calcul pur, en oboles entières.
 */

/** Part d'une cité : ce que son trésor reçoit. */
export interface LeagueShare {
  cityId: string;
  oboles: number;
}

/**
 * Parts du trésor `totalOboles` d'une ligue dissoute : à parts égales aux trésors de ses dernières cités (celles que la
 * dissolution fait sortir), à l'obole inférieure, le reste à la cité hégémon si elle en est, sinon à la première d'entre
 * elles par identifiant (ordre des chaînes, celui de la base pour des identifiants en minuscules) : jamais à une cité
 * partie. Sans dernière cité, tout va à l'hégémon. Seules les parts non nulles sont rendues, chaque cité une fois, dans
 * l'ordre des dernières cités ; leur somme est le trésor entier. La base refait ce calcul (migration 602).
 */
export function leagueTreasuryShares(input: {
  totalOboles: bigint;
  lastCityIds: readonly string[];
  hegemonCityId: string;
}): LeagueShare[] {
  const { totalOboles, lastCityIds, hegemonCityId } = input;
  if (totalOboles < 0n || totalOboles > BigInt(Number.MAX_SAFE_INTEGER))
    throw new RangeError('totalOboles must be a non-negative safe integer');
  if (new Set(lastCityIds).size !== lastCityIds.length) throw new RangeError('each last city once');
  if (lastCityIds.length === 0)
    return totalOboles > 0n ? [{ cityId: hegemonCityId, oboles: Number(totalOboles) }] : [];
  const count = BigInt(lastCityIds.length);
  const each = totalOboles / count;
  const rest = totalOboles - each * count;
  const heir = lastCityIds.includes(hegemonCityId)
    ? hegemonCityId
    : [...lastCityIds].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))[0];
  return lastCityIds
    .map((cityId) => ({ cityId, oboles: Number(each + (cityId === heir ? rest : 0n)) }))
    .filter((share) => share.oboles > 0);
}
