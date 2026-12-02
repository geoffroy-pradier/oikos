import { INITIAL_CONFIG } from '@oikos/config';
import {
  ADMIN_REQUEST_SIMULATION_ERROR_CODES,
  adminRequestSimulationInputSchema,
  adminRequestSimulationOutputSchema,
  SIMULATOR_ROLES,
} from '@oikos/contracts';
import { CandidateError, parseCandidate, unsimulatedFields } from '../balance/candidate';
import { defineCommand } from '../registry';

/**
 * Graine du banc des quatre cités (`WORLD_SEED`, `balance/world.ts`), que ce module ne charge pas : il lit sa
 * configuration au chargement et importe le moteur. Un test vérifie que les deux valeurs restent égales.
 */
export const DEFAULT_SIMULATION_SEED = 'banc-equilibrage-281';

/**
 * Demande une simulation d'une configuration candidate (docs/specs/15-back-office-olympe.md 15.2, #761) : une
 * version enregistrée ou une configuration complète. Le schéma la juge ici, avant toute simulation, en nommant chaque
 * champ fautif ; le scénario du banc (cités et recettes jouées) la juge au départ de la simulation, dans le moteur,
 * qui joue la référence et la candidate sur la base de simulation et garde le rapport. Une seule à la fois.
 */
export const adminRequestSimulation = defineCommand({
  name: 'admin.requestSimulation',
  admin: SIMULATOR_ROLES,
  input: adminRequestSimulationInputSchema,
  output: adminRequestSimulationOutputSchema,
  errors: ADMIN_REQUEST_SIMULATION_ERROR_CODES,
  errorByConstraint: {
    simulations_one_active: {
      code: 'SIMULATION_BUSY',
      message: 'A simulation is already queued or running.',
    },
  },
  async handler({ trx, userId, emit }, input) {
    let versionId: string | null = null;
    let payload: unknown;
    if ('versionId' in input.candidate) {
      const version = await trx
        .selectFrom('config.versions')
        .select(['id', 'payload'])
        .where('id', '=', input.candidate.versionId)
        .executeTakeFirst();
      if (!version)
        return {
          ok: false,
          error: { code: 'CONFIG_VERSION_NOT_FOUND', message: 'No such configuration version.' },
        };
      [versionId, payload] = [version.id, version.payload];
    } else payload = input.candidate.config;
    const text = JSON.stringify(payload);
    let candidate;
    try {
      // Le schéma, et l'horloge que le banc sait jouer ; les cités et recettes du scénario, au départ.
      candidate = parseCandidate(text, { slugs: [], recipes: [] });
    } catch (error) {
      if (!(error instanceof CandidateError)) throw error;
      const message = 'The candidate configuration is refused before any simulation.';
      return {
        ok: false,
        error: { code: 'CANDIDATE_INVALID', message, fields: [...error.errors] },
      };
    }
    const { id: simulationId } = await trx
      .insertInto('admin.simulations')
      .values({
        requested_by: userId,
        version_id: versionId,
        candidate: text,
        days: input.days,
        seed: input.seed ?? DEFAULT_SIMULATION_SEED,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    emit({
      type: 'SimulationRequested',
      payload: { simulationId, versionId, days: input.days, requestedBy: userId },
    });
    return {
      ok: true,
      data: { simulationId, unsimulated: unsimulatedFields(candidate, INITIAL_CONFIG) },
    };
  },
});
