/**
 * Âge déclaré (docs/specs/18-indicateurs-risques-conformite.md, Conformité ; #750). Le joueur ne déclare que son mois
 * et son année de naissance : le jour en est inconnu. Décision : le mois de naissance compte en entier, de sorte que
 * l'âge n'est jamais surestimé. Né en mars 2008, on a 18 ans révolus le 1er avril 2026, pas avant, quel que soit le
 * jour réel de sa naissance ; ce 1er avril est le jour de l'anniversaire retenu, compris.
 * Fonctions pures : la date du jour se lit dans le fuseau de l'horloge du jeu (`localTime`), par l'appelant.
 */

/** Mois (1 à 12) et année de naissance déclarés. */
export interface BirthMonth {
  year: number;
  month: number;
}

/** Date civile locale ; seuls l'année et le mois comptent. */
export interface CalendarMonth {
  year: number;
  month: number;
}

/** Rang d'un mois depuis l'an 0 : deux mois se comparent par lui. */
const monthRank = ({ year, month }: CalendarMonth) => year * 12 + (month - 1);

/**
 * Années révolues à une date, le mois de naissance compté en entier : elles augmentent le premier jour du mois qui suit
 * le mois de naissance. Négatif pour une naissance déclarée après la date.
 */
export function completedYears(birth: BirthMonth, on: CalendarMonth): number {
  return Math.floor((monthRank(on) - monthRank(birth) - 1) / 12);
}

/** Vrai si le compte a au moins `years` ans révolus à la date (âge minimal d'inscription, majorité). */
export function hasCompletedYears(birth: BirthMonth, years: number, on: CalendarMonth): boolean {
  return completedYears(birth, on) >= years;
}

/** Vrai si le compte est majeur à la date. Sans déclaration (compte d'avant #750), il ne l'est pas. */
export function isAdult(birth: BirthMonth | null, on: CalendarMonth, adultAge: number): boolean {
  return birth !== null && hasCompletedYears(birth, adultAge, on);
}

/** Vrai si `next` déclare une naissance strictement plus tardive que `current` : un âge plus jeune. */
export function isYoungerDeclaration(next: BirthMonth, current: BirthMonth): boolean {
  return monthRank(next) > monthRank(current);
}
