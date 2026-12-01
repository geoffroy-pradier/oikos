/**
 * Conflits (docs/specs/06-cites-politique-communaute.md, 6.5 ; #741). Une cité déclare par décret un embargo, un blocus
 * ou une guerre de course à une cité ou à une ligue ; sa ligue et celle de la cité visée y entrent avec leurs cités
 * (défense mutuelle). Le conflit dure un nombre de jours fixé à sa déclaration, et finit plus tôt si chaque camp
 * applique un décret de paix. Aucun effet ne détruit de bien : droit de port majoré, routes fermées, trajets allongés.
 */
export const CONFLICT_KINDS = ['embargo', 'blockade', 'privateering'] as const;
export type ConflictKind = (typeof CONFLICT_KINDS)[number];
/** Fin d'un conflit : la paix des deux camps, ou le terme de ses jours. */
export const CONFLICT_OUTCOMES = ['peace', 'expired'] as const;
export type ConflictOutcome = (typeof CONFLICT_OUTCOMES)[number];
/** Camp d'une cité dans un conflit : celui de la cité qui déclare, ou celui qui est visé. */
export const CONFLICT_SIDES = ['declarer', 'target'] as const;
export type ConflictSide = (typeof CONFLICT_SIDES)[number];
