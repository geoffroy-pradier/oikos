import { z } from 'zod';

/**
 * Ligues (docs/specs/06-cites-politique-communaute.md, 6.5 ; 05-economie.md, 5.6 ; #738). Tarif préférentiel : le droit
 * de port d'un navire d'une maison d'une cité membre, arrivant dans un port d'une cité de la même ligue, a une remise de
 * `portDuesDiscountBps` points de base (10 000 : le droit entier). Une version sans cette section, comme la
 * configuration initiale, n'en accorde aucune. Règle publique : les joueurs la lisent avec les taux de chaque cité.
 */
export const leaguesSchema = z.strictObject({
  portDuesDiscountBps: z.number().int().min(0).max(10_000),
});
export type Leagues = z.infer<typeof leaguesSchema>;
