import { z } from 'zod';

/**
 * Épreuves des Jeux de l'Olympiade (docs/specs/06-cites-politique-communaute.md, 6.6 ; #748), liste fermée que la base
 * et les contrats reprennent : le meilleur résultat d'exploitation d'une maison (4.1), le plus grand nombre d'heures de
 * mer de ses voyages arrivés, sa plus grande dépense de liturgies, et pour une cité sa plus grande dépense de fêtes.
 */
export const GAMES_EVENTS = [
  'operating_result',
  'sea_hours',
  'liturgy_spending',
  'festival_spending',
] as const;
export type GamesEvent = (typeof GAMES_EVENTS)[number];

/** Épreuves qui classent les cités ; les autres classent les maisons. */
export const GAMES_CITY_EVENTS: readonly GamesEvent[] = ['festival_spending'];

const oboles = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);

/**
 * Un rang récompensé : sa récompense en oboles, payée par le robinet `faucet_games_rewards` (5.5), et son titre, un
 * identifiant que l'interface traduit, ou aucun.
 */
export const gamesRankSchema = z.strictObject({
  rewardOboles: oboles,
  title: z
    .string()
    .regex(/^[a-z][a-z0-9_]{0,31}$/)
    .nullable(),
});

/**
 * Jeux de l'Olympiade (6.6, #748) : une Olympiade dure `olympiadDays` jours de jeu, comptés comme les saisons depuis le
 * lundi 5 janvier 1970. À sa fin, chaque épreuve ouverte (présente dans `events`) classe ses concurrents, et le rang n
 * reçoit la récompense et le titre du n-ième élément de `ranks` ; il y a autant de rangs que d'éléments.
 */
export const gamesSchema = z.strictObject({
  olympiadDays: z.number().int().min(1).max(3_660),
  events: z
    .array(
      z.strictObject({
        id: z.enum(GAMES_EVENTS),
        ranks: z.array(gamesRankSchema).min(1).max(10),
      }),
    )
    .max(GAMES_EVENTS.length)
    .refine(
      (events) => new Set(events.map((event) => event.id)).size === events.length,
      'each event appears once',
    ),
});
export type GamesRules = z.infer<typeof gamesSchema>;
