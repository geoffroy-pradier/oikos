import { z } from 'zod';

/**
 * Épreuves des Jeux de l'Olympiade (docs/specs/06-cites-politique-communaute.md, 6.6 ; #748) : liste fermée de codes que
 * la base vérifie aussi et que la configuration reprend (`games.events`). La dernière classe les cités.
 */
export const GAMES_EVENTS = [
  'operating_result',
  'sea_hours',
  'liturgy_spending',
  'festival_spending',
] as const;
export type GamesEventId = (typeof GAMES_EVENTS)[number];

/**
 * La clôture a conclu une Olympiade (jours de jeu `firstDay` à `lastDay`) : chaque rang de chaque épreuve ouverte, la
 * maison ou la cité classée, sa récompense en oboles (payée par `faucet_games_rewards`) et son titre. Les événements
 * de domaine ne sont lus que par le serveur ; un rang sans concurrent n'y figure pas.
 */
export const gamesConcludedSchema = z.strictObject({
  type: z.literal('GamesConcluded'),
  payload: z.strictObject({
    /** Le monde des Jeux : l'événement ne porte pas de cité, la chronique de chaque cité du monde l'annonce. */
    worldId: z.uuid(),
    olympiad: z.number().int(),
    firstDay: z.number().int(),
    lastDay: z.number().int(),
    results: z.array(
      z.strictObject({
        resultId: z.uuid(),
        event: z.enum(GAMES_EVENTS),
        rank: z.number().int().min(1).max(10),
        houseId: z.uuid().nullable(),
        cityId: z.uuid().nullable(),
        reward: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
        title: z
          .string()
          .regex(/^[a-z][a-z0-9_]{0,31}$/)
          .nullable(),
      }),
    ),
  }),
});
export type GamesConcluded = z.infer<typeof gamesConcludedSchema>;
