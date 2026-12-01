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

/** Issue de l'élection de l'hégémon : la cité qui l'est ensuite, ses voix, et les bulletins comptés. */
export interface HegemonDecision {
  outcome: 'elected' | 'tie';
  cityId: string;
  votes: number;
  ballots: number;
}

/**
 * Dépouillement de l'élection de l'hégémon (6.5 ; #739) : `votes` donne les voix comptées de chaque cité choisie. La
 * cité qui en a le plus, seule en tête, est élue, fût-ce l'hégémon sortant ; une égalité en tête, sans bulletin
 * comprise, garde l'hégémon sortant `hegemonCityId`. La base refait ce calcul (migration 20261201001000).
 */
export function hegemonOutcome(input: {
  votes: Readonly<Record<string, number>>;
  hegemonCityId: string;
}): HegemonDecision {
  const { votes, hegemonCityId } = input;
  const counts = Object.values(votes);
  for (const value of counts)
    if (!Number.isSafeInteger(value) || value < 1) throw new RangeError(`Invalid votes ${value}`);
  const ballots = counts.reduce((sum, value) => sum + value, 0);
  const top = Math.max(0, ...counts);
  const leaders = Object.keys(votes).filter((cityId) => votes[cityId] === top);
  const [elected] = leaders;
  if (leaders.length === 1 && elected !== undefined)
    return { outcome: 'elected', cityId: elected, votes: top, ballots };
  return { outcome: 'tie', cityId: hegemonCityId, votes: votes[hegemonCityId] ?? 0, ballots };
}

/**
 * Jour de jeu où commence le mandat que pourvoit la prochaine élection de l'hégémon, son vote s'ouvrant `votingDays`
 * jours avant (#739). Les mandats s'enchaînent : la fin du précédent ; pour une ligue sans élection passée, `termDays`
 * jours après cette clôture, la fondatrice restant l'hégémon d'ici là. Si les clôtures ont manqué l'ouverture du vote
 * (moteur arrêté), il s'ouvre à cette clôture avec sa durée entière, et l'hégémon sortant reste d'ici là.
 */
export function hegemonTermStartDay(input: {
  gameDay: number;
  previousTermEndDay: number | null;
  termDays: number;
  votingDays: number;
}): number {
  const { gameDay, previousTermEndDay, termDays, votingDays } = input;
  if (![termDays, votingDays].every(Number.isInteger) || votingDays < 1 || votingDays > termDays)
    throw new RangeError('the vote must fit in a term');
  return previousTermEndDay === null
    ? gameDay + termDays
    : Math.max(previousTermEndDay, gameDay + votingDays);
}
