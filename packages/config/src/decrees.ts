import { z } from 'zod';

/**
 * Décrets (docs/specs/06-cites-politique-communaute.md, 6.3 ; #261). Le catalogue est fermé : le moteur ne
 * connaît que les modèles de `models`, et une version de configuration n'ouvre que ceux qu'elle borne. Les
 * paramètres d'un décret sont validés contre ces bornes (`boundedDecreeParamsSchemas` de `@oikos/contracts`,
 * qui reprend ce catalogue et ces plafonds techniques ; un test de `apps/api` vérifie qu'ils restent alignés).
 * Lue par les joueurs (vue `public.decree_rules`) : n'y ranger aucun paramètre qui doive rester caché.
 */
const id = z.string().regex(/^[a-z][a-z0-9_]{1,31}$/);
const days = z.number().int().min(1).max(366);
/** Montant d'une dépense, en oboles : au plus mille milliards, loin sous les entiers sûrs. */
const oboles = z.number().int().min(1).max(1_000_000_000_000);
/** Genres de conflit (6.5, #741) : embargo, blocus, guerre de course. */
export const CONFLICT_KINDS = ['embargo', 'blockade', 'privateering'] as const;

export const decreesSchema = z.strictObject({
  /** Durée du vote : au moins autant de jours de jeu pleins après la proposition. */
  votingDays: days,
  /** Quorum : votes exprimés au moins égaux à cette part des citoyens de la cité, en points de base. */
  quorumBps: z.number().int().min(0).max(10_000),
  /** Décrets proposés et non encore dépouillés, par cité. */
  maxOpenPerCity: z.number().int().min(1).max(100),
  /** Plafond d'un décret de dépense, en part du trésor de la cité à la proposition (points de base). */
  spendingCapShareBps: z.number().int().min(0).max(10_000),
  /** Modèles ouverts et bornes de leurs paramètres ; un modèle absent ne se propose pas. */
  models: z.strictObject({
    /** Taux de la taxe de marché de la cité, borné par le monde (au plus le plafond de `marketTax`). */
    market_tax_rate: z
      .strictObject({
        minRateBps: z.number().int().min(0).max(5000),
        maxRateBps: z.number().int().min(0).max(5000),
      })
      .optional(),
    /** Coefficient du droit de port de la cité, borné par le monde, de ×0 à ×10. */
    port_dues: z
      .strictObject({
        minCoefficientBps: z.number().int().min(0).max(100_000),
        maxCoefficientBps: z.number().int().min(0).max(100_000),
      })
      .optional(),
    /** Grands travaux : un montant pris au trésor de la cité. */
    public_works: z.strictObject({ minOboles: oboles, maxOboles: oboles }).optional(),
    /** Fête : un montant, une durée en jours de jeu et des biens, pris dans `goodIds`. */
    festival: z
      .strictObject({
        minOboles: oboles,
        maxOboles: oboles,
        minDays: days,
        maxDays: days,
        /** Biens qu'une fête peut célébrer (identifiants de `goods`), sans doublon. */
        goodIds: z.array(id).min(1).max(60),
        /** Biens d'une même fête, au plus. */
        maxGoods: z.number().int().min(1).max(20),
        /**
         * Hausse de la demande des PNJ de la cité pour chaque bien d'une fête (#263), en points de base :
         * celle d'une fête de `maxOboles` en un jour ; une fête en donne la part de sa dépense par jour, et
         * les fêtes d'un même bien ne la dépassent pas ensemble. Absente : une fête ne change pas la demande.
         */
        demandBoostBps: z.number().int().min(0).max(10_000).optional(),
      })
      .optional(),
    /**
     * Ostracisme (6.4, #722) : adopté, le décret ouvre un vote où chaque citoyen inscrit un nom. Le plus nommé,
     * seul en tête et si les bulletins atteignent `quorumBps` des citoyens, est écarté des charges publiques
     * `ostracismDays` jours de jeu ; une cité n'ouvre pas deux votes à moins de `intervalDays` jours d'écart.
     */
    ostracism: z
      .strictObject({
        votingDays: days,
        quorumBps: z.number().int().min(0).max(10_000),
        ostracismDays: days,
        intervalDays: days,
      })
      .optional(),
    /**
     * Ligues (6.5, #737) : une cité fonde une ligue, une autre demande à y entrer, la cité hégémon l'admet, une cité
     * la quitte. Une admission qui porterait la ligue au-delà de `maxCities` cités (cinq au plus) est caduque.
     * Le plafond de cinq est repris par les camps d'un conflit (`packages/contracts/src/conflict.ts`) : ils changent ensemble.
     */
    league_found: z.strictObject({}).optional(),
    league_join: z.strictObject({}).optional(),
    league_admit: z.strictObject({ maxCities: z.number().int().min(2).max(5) }).optional(),
    league_leave: z.strictObject({}).optional(),
    /**
     * Contribution d'une cité au trésor de sa ligue (6.5, #738) : un montant pris au trésor de la cité, dans la part
     * `spendingCapShareBps` comme une dépense, versé au trésor de la ligue visée.
     */
    league_contribution: z.strictObject({ minOboles: oboles, maxOboles: oboles }).optional(),
    /**
     * Déclaration d'un conflit (6.5, #741) à une cité ou à une ligue, d'un genre de `kinds`, chacun une fois. Le conflit
     * dure `days` jours de jeu ; un embargo majore de `embargoSurchargeBps` le droit de port des navires du camp adverse
     * dans les ports du camp déclarant, une guerre de course allonge de `privateeringDelayBps` les trajets entre les deux
     * camps, comme une tempête de cette ampleur. Ces valeurs sont fixées au conflit à sa déclaration.
     */
    conflict_declare: z
      .strictObject({
        kinds: z.array(z.enum(CONFLICT_KINDS)).min(1).max(CONFLICT_KINDS.length),
        days,
        embargoSurchargeBps: z.number().int().min(0).max(10_000),
        privateeringDelayBps: z.number().int().min(0).max(10_000),
      })
      .optional(),
    /** Paix (6.5, #741) : un conflit finit quand chaque camp a appliqué un décret de paix d'une de ses cités. */
    conflict_peace: z.strictObject({}).optional(),
    /**
     * Contribution du trésor d'une ligue à un conflit (6.5, #1230), décrétée par sa cité hégémon : un montant pris au
     * trésor de la ligue, sans autre plafond que ce trésor, détruit au puits des contributions aux conflits.
     */
    league_conflict_contribution: z
      .strictObject({ minOboles: oboles, maxOboles: oboles })
      .optional(),
  }),
});
export type Decrees = z.infer<typeof decreesSchema>;

/**
 * Contrôles qui demandent le reste de la configuration ou plusieurs champs : chaque minimum au plus égal
 * à son maximum, des biens de fête connus, chacun une fois, et chaque genre de conflit une fois. Rend des chemins sous `decrees`.
 */
export function decreesIssues(
  decrees: Decrees,
  goods: ReadonlySet<string>,
): { path: (string | number)[]; message: string }[] {
  const issues: { path: (string | number)[]; message: string }[] = [];
  // Chaque borne `minX` a sa borne `maxX` dans le même modèle.
  for (const [model, bounds] of Object.entries(decrees.models))
    for (const [key, min] of Object.entries(bounds ?? {})) {
      const max: unknown = (bounds as Record<string, unknown>)[`max${key.slice(3)}`];
      if (key.startsWith('min') && typeof min === 'number' && typeof max === 'number' && min > max)
        issues.push({
          path: ['models', model, `max${key.slice(3)}`],
          message: 'below the minimum',
        });
    }
  decrees.models.festival?.goodIds.forEach((goodId, index, all) => {
    if (!goods.has(goodId) || all.indexOf(goodId) < index)
      issues.push({
        path: ['models', 'festival', 'goodIds', index],
        message: `unknown or duplicate good "${goodId}"`,
      });
  });
  decrees.models.conflict_declare?.kinds.forEach((kind, index, all) => {
    if (all.indexOf(kind) < index)
      issues.push({
        path: ['models', 'conflict_declare', 'kinds', index],
        message: `duplicate conflict kind "${kind}"`,
      });
  });
  return issues;
}
