import { z } from 'zod';

const id = z.string().regex(/^[a-z][a-z0-9_]{1,31}$/);

/**
 * Contributions aux conflits et tribut (docs/specs/06-cites-politique-communaute.md, 6.5 ; 05-economie.md, 5.5 ; #742).
 * Une maison citoyenne d'une cité d'un camp contribue en oboles (détruites, puits `sink_conflict_contributions`), en
 * vivres de `supplyGoodIds` (détruits, extrémité `conflict_supplies`, au prix de référence du bien) ou en galères (à quai
 * jusqu'à la fin du conflit, au prix d'achat de leur classe). Le camp au plus fort score gagne, au terme, un tribut de
 * `tributeShareBps` du trésor de chaque cité vaincue ; chaque maison qui a contribué gagne `honorGain` de Timè à la fin.
 * Une version sans cette section, comme la configuration initiale, n'ouvre aucune contribution et ne lève aucun tribut.
 */
export const conflictsSchema = z.strictObject({
  /** Biens acceptés comme vivres (identifiants de `goods`), chacun une fois ; vide : aucun vivre. */
  supplyGoodIds: z.array(id).max(60),
  /** Part du trésor de chaque cité vaincue versée en tribut, en points de base ; nulle : aucun tribut. */
  tributeShareBps: z.number().int().min(0).max(10_000),
  /** Timè gagnée par chaque maison qui a contribué, une fois par conflit, à sa fin (motif `conflict_contribution`). */
  honorGain: z.number().int().min(0).max(1_000_000_000),
});
export type Conflicts = z.infer<typeof conflictsSchema>;

/** Vivres connus du catalogue des biens, chacun une fois. Rend des chemins sous `conflicts`. */
export function conflictsIssues(
  conflicts: Conflicts,
  goods: ReadonlySet<string>,
): { path: (string | number)[]; message: string }[] {
  return conflicts.supplyGoodIds.flatMap((goodId, index, all) =>
    !goods.has(goodId) || all.indexOf(goodId) < index
      ? [{ path: ['supplyGoodIds', index], message: `unknown or duplicate good "${goodId}"` }]
      : [],
  );
}
