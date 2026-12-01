/**
 * Jeux de l'Olympiade (docs/specs/06-cites-politique-communaute.md, 6.6 ; #748) : calendrier des Olympiades et
 * classement d'une épreuve. Fonctions pures, en entiers ; les règles viennent de la configuration (`games`).
 */
import { seasonFirstGameDay, seasonOfGameDay } from './clock';

/** Olympiade d'un jour de jeu : des Olympiades de `olympiadDays` jours, comptées comme les saisons. */
export function olympiadOfGameDay(gameDay: number, olympiadDays: number): number {
  return seasonOfGameDay(gameDay, olympiadDays);
}

/** Premier et dernier jour de jeu d'une Olympiade, bornes comprises. */
export function olympiadGameDays(olympiad: number, olympiadDays: number) {
  const first = seasonFirstGameDay(olympiad, olympiadDays);
  return { first, last: first + olympiadDays - 1 };
}

/**
 * Olympiades que conclut la clôture du jour `gameDay`, dont la précédente clôture jouée est celle du jour `lastDay`
 * (`null` : aucune) : celles finies depuis, de la plus ancienne à la plus récente. Aucune pour la première clôture
 * d'un monde, ni pour une clôture de la même Olympiade que la précédente ; plusieurs après une longue interruption.
 */
export function olympiadsToConclude(
  lastDay: number | null,
  gameDay: number,
  olympiadDays: number,
): number[] {
  if (lastDay === null || lastDay >= gameDay) return [];
  const current = olympiadOfGameDay(gameDay, olympiadDays);
  const concluded: number[] = [];
  for (let olympiad = olympiadOfGameDay(lastDay, olympiadDays); olympiad < current; olympiad += 1)
    concluded.push(olympiad);
  return concluded;
}

/**
 * Un concurrent d'une épreuve : une maison ou une cité, son score (en oboles ou en heures) et son rang d'ancienneté
 * (0 : la plus ancienne). Une maison PNJ de secours ou exclue est présentée avec son drapeau : elle n'est jamais classée.
 */
export interface GamesCandidate {
  id: string;
  score: bigint;
  seniority: number;
  npc: boolean;
  excluded: boolean;
}

/** Ce que la configuration donne à un rang : sa récompense en oboles et son titre, ou aucun. */
export interface GamesRankReward {
  rewardOboles: number;
  title: string | null;
}

export type GamesPlace<T> = T & { rank: number; rewardOboles: number; title: string | null };

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Classement d'une épreuve : les concurrents classables (ni PNJ, ni exclus, score strictement positif), par score
 * décroissant, à égalité le plus ancien, puis le plus petit identifiant ; les `ranks.length` premiers prennent, dans
 * l'ordre, le rang 1, 2… avec la récompense et le titre de leur rang. Le résultat ne dépend pas de l'ordre des
 * concurrents ; un identifiant en double est refusé.
 */
export function rankGamesEvent<T extends GamesCandidate>(
  candidates: readonly T[],
  ranks: readonly GamesRankReward[],
): GamesPlace<T>[] {
  if (new Set(candidates.map((candidate) => candidate.id)).size !== candidates.length)
    throw new RangeError('Duplicate games candidate');
  return candidates
    .filter((candidate) => !candidate.npc && !candidate.excluded && candidate.score > 0n)
    .sort(
      (a, b) =>
        (a.score > b.score ? -1 : a.score < b.score ? 1 : 0) ||
        a.seniority - b.seniority ||
        compare(a.id, b.id),
    )
    .slice(0, ranks.length)
    .map((candidate, index) => {
      const reward = ranks[index] as GamesRankReward;
      return {
        ...candidate,
        rank: index + 1,
        rewardOboles: reward.rewardOboles,
        title: reward.title,
      };
    });
}
