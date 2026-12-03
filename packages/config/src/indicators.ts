import { z } from 'zod';

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}

/**
 * Valeurs lues pour les versions publiées avant les indicateurs de réussite (#1488) : les cibles de lancement de la
 * spécification 18. FIGÉES : une version déjà publiée doit se relire à l'identique.
 */
export const DEFAULT_INDICATORS = deepFreeze({
  windowDays: 7,
  costWindowDays: 30,
  retention: [
    { days: 1, minBps: 4_000 },
    { days: 7, minBps: 2_000 },
    { days: 30, minBps: 1_000 },
  ],
  sessionsPerActivePlayerPerDayMin: 3,
  votedOrWroteMinBps: 5_000,
  contractMinBps: 3_000,
  payingMinBps: 300,
  aiCostMaxMicroEuros: 100_000,
});

/**
 * Indicateurs de réussite (docs/specs/18-indicateurs-risques-conformite.md ; #1488) : fenêtres de mesure et cibles
 * que la page Indicateurs d'Olympe lit. Rien du jeu ne s'y règle : hors d'une cible, Olympe écrit une alerte.
 * Les parts sont en points de base (10 000 : tous les joueurs actifs).
 */
export const indicatorsSchema = z.strictObject({
  /** Fenêtre, en jours, des joueurs actifs et des parts mesurées sur eux (votes et écrits, contrats, abonnés). */
  windowDays: z.number().int().min(1).max(90),
  /** Fenêtre, en jours, du coût IA par joueur actif : le mois de la cible. */
  costWindowDays: z.number().int().min(1).max(90),
  /**
   * Rétention : pour chaque délai en jours, la part minimale des nouveaux joueurs (première commande, jour UTC) qui
   * reviennent ce jour-là. Les délais sont distincts.
   */
  retention: z
    .array(
      z.strictObject({
        days: z.number().int().min(1).max(365),
        minBps: z.number().int().min(0).max(10_000),
      }),
    )
    .min(1)
    .max(6)
    .refine((rows) => new Set(rows.map((row) => row.days)).size === rows.length, {
      message: 'duplicate days',
    }),
  /** Sessions par joueur actif et par jour, au moins. Sans source de sessions, la page dit « non mesuré ». */
  sessionsPerActivePlayerPerDayMin: z.number().int().min(1).max(100),
  /** Part minimale des joueurs actifs qui ont voté ou écrit dans la fenêtre. */
  votedOrWroteMinBps: z.number().int().min(0).max(10_000),
  /** Part minimale des joueurs actifs engagés dans un contrat avec un autre joueur. */
  contractMinBps: z.number().int().min(0).max(10_000),
  /** Part minimale des joueurs actifs qui paient (droit en vigueur). */
  payingMinBps: z.number().int().min(0).max(10_000),
  /** Coût IA estimé maximal par joueur actif sur `costWindowDays`, en millionièmes d'euro. */
  aiCostMaxMicroEuros: z.number().int().min(0).max(100_000_000),
});
