import { z } from 'zod';
import { CONFIG_EDITOR_ROLES } from './admin';

/*
 * Simulateur d'Olympe (docs/specs/15-back-office-olympe.md 15.1 et 15.2, #761) : une demande de simulation d'une
 * configuration candidate, jouée par le moteur sur une base de simulation distincte de celle du jeu, et son rapport.
 */

/** Rôles du simulateur : ceux qui éditent les paramètres (15.3). */
export const SIMULATOR_ROLES = CONFIG_EDITOR_ROLES;
/** Jours mesurés d'une simulation demandée par Olympe : au moins 2, comme la commande locale, au plus 30 (15.2). */
export const SIMULATION_MIN_DAYS = 2;
export const SIMULATION_MAX_DAYS = 30;
/** Longueur de la graine, en caractères (la base la tient aussi). */
export const SIMULATION_MIN_SEED = 16;
export const SIMULATION_MAX_SEED = 128;

export const adminRequestSimulationInputSchema = z.strictObject({
  /** Une version enregistrée, ou une configuration complète ; le schéma de `packages/config` la juge ensuite. */
  candidate: z.union([
    z.strictObject({ versionId: z.uuid() }),
    z.strictObject({ config: z.record(z.string(), z.unknown()) }),
  ]),
  days: z.int().min(SIMULATION_MIN_DAYS).max(SIMULATION_MAX_DAYS).default(SIMULATION_MAX_DAYS),
  /** Graine des deux mondes ; absente, celle du banc. La base en tient la longueur, de 16 à 128 caractères. */
  seed: z.string().min(SIMULATION_MIN_SEED).max(SIMULATION_MAX_SEED).optional(),
});
export type AdminRequestSimulationInput = z.input<typeof adminRequestSimulationInputSchema>;
export const adminRequestSimulationOutputSchema = z.object({
  simulationId: z.uuid(),
  /** Champs de la candidate que le scénario du banc remplace : dits avant de jouer, ils ne sont pas simulés. */
  unsimulated: z.array(z.string()),
});
export const ADMIN_REQUEST_SIMULATION_ERROR_CODES = [
  'FORBIDDEN',
  'CONFIG_VERSION_NOT_FOUND',
  /** Le schéma ou le scénario du banc refuse la candidate : `fields` nomme chaque champ fautif (`chemin: raison`). */
  'CANDIDATE_INVALID',
  /** Une simulation attend ou tourne déjà : une seule à la fois. */
  'SIMULATION_BUSY',
] as const;

export const simulationRequestedSchema = z.strictObject({
  type: z.literal('SimulationRequested'),
  payload: z.strictObject({
    simulationId: z.uuid(),
    versionId: z.uuid().nullable(),
    days: z.int().positive(),
    requestedBy: z.uuid(),
  }),
});

export const simulationStateSchema = z.enum(['queued', 'running', 'done', 'failed']);
export const adminSimulationSchema = z.object({
  id: z.uuid(),
  state: simulationStateSchema,
  requestedBy: z.uuid(),
  versionId: z.uuid().nullable(),
  days: z.int(),
  seed: z.string(),
  createdAt: z.iso.datetime(),
  startedAt: z.iso.datetime().nullable(),
  finishedAt: z.iso.datetime().nullable(),
  error: z.string().nullable(),
});
export type AdminSimulation = z.infer<typeof adminSimulationSchema>;
/** `GET /api/admin/simulations` : les plus récentes d'abord, sans rapport. */
export const adminSimulationsSchema = z.object({ simulations: z.array(adminSimulationSchema) });
/** `GET /api/admin/simulations/:id` : une simulation et son rapport, nul tant qu'elle n'est pas finie. */
export const adminSimulationReportSchema = adminSimulationSchema.extend({
  report: z.record(z.string(), z.unknown()).nullable(),
});
export type AdminSimulationReport = z.infer<typeof adminSimulationReportSchema>;

/** Groupes d'indicateurs du rapport, dans l'ordre du banc (`GROUPS` de `apps/api/src/balance/report.ts`, que son test garde égal). */
export const SIMULATION_INDICATOR_GROUPS = [
  'inflation',
  'supply',
  'flow',
  'coverage',
  'population',
  'margin',
  'gini',
] as const;
export type SimulationIndicatorGroup = (typeof SIMULATION_INDICATOR_GROUPS)[number];

/** Indicateurs d'une partie, à plat : `groupe/clé` vers un entier, ou nul quand il n'existe pas (rapport du banc). */
const indicatorsSchema = z.record(z.string(), z.number().nullable());
/**
 * Rapport d'une simulation terminée (`Report` de `apps/api/src/balance/report.ts`) : les indicateurs de la référence
 * et de la candidate, l'écart de chacun (candidate moins référence) et les champs que le banc ne simule pas.
 * L'API rend `report` tel que le moteur l'a gardé ; l'écran le juge avec ce schéma avant de le montrer.
 */
export const simulationReportSchema = z.object({
  seed: z.string(),
  days: z.int(),
  unsimulated: z.array(z.string()),
  reference: indicatorsSchema,
  candidate: indicatorsSchema,
  deltas: indicatorsSchema,
  deltaPercents: indicatorsSchema,
});
export type SimulationReport = z.infer<typeof simulationReportSchema>;
