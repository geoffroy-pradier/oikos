import { z } from 'zod';

/**
 * Ligues (docs/specs/06-cites-politique-communaute.md, 6.5 ; 05-economie.md, 5.6 ; #738). Tarif préférentiel : le droit
 * de port d'un navire d'une maison d'une cité membre, arrivant dans un port d'une cité de la même ligue, a une remise de
 * `portDuesDiscountBps` points de base (10 000 : le droit entier). Une version sans cette section, comme la
 * configuration initiale, n'en accorde aucune. Règle publique : les joueurs la lisent avec les taux de chaque cité.
 *
 * Élection de l'hégémon (#739) : un mandat de `hegemonTermDays` jours de jeu, précédé d'un vote de `hegemonVotingDays`
 * jours, au plus le mandat. Les deux vont ensemble ; sans eux, aucune élection ne s'ouvre, et la fondatrice reste
 * l'hégémon (une élection déjà ouverte est dépouillée à ses dates).
 */
export const leaguesSchema = z
  .strictObject({
    portDuesDiscountBps: z.number().int().min(0).max(10_000),
    hegemonTermDays: z.number().int().min(1).max(366).optional(),
    hegemonVotingDays: z.number().int().min(1).max(366).optional(),
  })
  .refine(
    (leagues) =>
      (leagues.hegemonTermDays === undefined) === (leagues.hegemonVotingDays === undefined),
    { message: 'the hegemon term and vote go together', path: ['hegemonVotingDays'] },
  )
  .refine((leagues) => (leagues.hegemonVotingDays ?? 0) <= (leagues.hegemonTermDays ?? 366), {
    message: 'the vote must fit in a term',
    path: ['hegemonVotingDays'],
  });
export type Leagues = z.infer<typeof leaguesSchema>;
