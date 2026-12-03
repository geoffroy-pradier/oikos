import { z } from 'zod';

/**
 * Indicateurs de réussite d'Olympe (docs/specs/18-indicateurs-risques-conformite.md ; `GET /api/admin/indicators`,
 * #1488). Des agrégats seulement : un numérateur, un dénominateur, jamais un compte ni une maison.
 */
export const ADMIN_INDICATOR_IDS = [
  'retention',
  'sessions',
  'votedOrWrote',
  'contract',
  'paying',
  'aiCost',
] as const;
export type AdminIndicatorId = (typeof ADMIN_INDICATOR_IDS)[number];

export const adminIndicatorsSchema = z.object({
  /** Instant de la mesure (ISO 8601), fenêtre des joueurs actifs et fenêtre du coût IA, en jours (configuration). */
  measuredAt: z.iso.datetime(),
  windowDays: z.number().int().positive(),
  costWindowDays: z.number().int().positive(),
  indicators: z.array(
    z.object({
      id: z.enum(ADMIN_INDICATOR_IDS),
      /** Délai de la rétention, en jours ; `null` pour les autres. */
      days: z.number().int().positive().nullable(),
      /**
       * `share` : part en points de base ; `perDay` : nombre par joueur actif et par jour ; `cost` : millionièmes
       * d'euro par joueur actif.
       */
      unit: z.enum(['share', 'perDay', 'cost']),
      /** Numérateur et dénominateur de la mesure (joueurs, ou millionièmes d'euro pour le coût) ; `null` : non mesuré. */
      numerator: z.number().int().nonnegative().nullable(),
      denominator: z.number().int().nonnegative().nullable(),
      /** Valeur arrondie ; `null` sans joueur à compter, et pour un indicateur non mesuré. */
      value: z.number().nonnegative().nullable(),
      /** Cible de la configuration : minimale (`min`) ou maximale (`max`). */
      target: z.number().nonnegative(),
      bound: z.enum(['min', 'max']),
      /** `unmeasured` : aucune source en base ; `unknown` : aucun joueur actif ; `missed` : alerte écrite. */
      status: z.enum(['met', 'missed', 'unknown', 'unmeasured']),
    }),
  ),
});
export type AdminIndicators = z.infer<typeof adminIndicatorsSchema>;
