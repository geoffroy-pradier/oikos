import {
  ACCOUNT_CORRECT_BIRTH_ERROR_CODES,
  accountCorrectBirthInputSchema,
  accountCorrectBirthOutputSchema,
} from '@oikos/contracts';
import { isYoungerDeclaration, localTime } from '@oikos/sim';
import { defineCommand, type CommandResult } from '../registry';

const refuse = (code: string, message: string): CommandResult<never> => ({
  ok: false,
  error: { code, message },
});

/** Refus d'une correction qui ne rajeunit pas la déclaration, en commande comme en base. */
export const BIRTH_NOT_YOUNGER = {
  code: 'BIRTH_NOT_YOUNGER',
  message: 'Only the team declares an earlier birth.',
};

/**
 * Le compte corrige sa déclaration de naissance vers un âge plus jeune (docs/specs/18-indicateurs-risques-conformite.md,
 * Conformité ; #750). Ouverte même à un compte suspendu ou exclu : rectifier sa donnée n'est pas jouer. La base date la
 * correction et refuse qu'un compte se vieillisse lui-même (`birth_declarations_older_by_team`).
 */
export const accountCorrectBirth = defineCommand({
  name: 'account.correctBirth',
  input: accountCorrectBirthInputSchema,
  output: accountCorrectBirthOutputSchema,
  errors: ACCOUNT_CORRECT_BIRTH_ERROR_CODES,
  moderation: 'exempt',
  // Le mois et l'année n'entrent au journal ni en clair ni dans l'empreinte de l'entrée.
  personalFields: ['birth'],
  errorByConstraint: {
    birth_declarations_older_by_team: BIRTH_NOT_YOUNGER,
    birth_declarations_not_future: {
      code: 'BIRTH_IN_FUTURE',
      message: 'A birth is not in the future.',
    },
  },
  async handler({ trx, userId, emit, config, now }, input) {
    // Postérieure au mois en cours, au jour de la commande dans le fuseau du jeu : pas encore née.
    if (isYoungerDeclaration(input.birth, localTime(now, config.clock.timezone)))
      return refuse('BIRTH_IN_FUTURE', 'A birth is not in the future.');
    // Verrou de la ligne : deux corrections simultanées, ou une du compte et une de l'équipe, s'ordonnent.
    const current = await trx
      .selectFrom('game.birth_declarations')
      .select(['birth_year', 'birth_month'])
      .where('user_id', '=', userId)
      .forUpdate()
      .executeTakeFirst();
    if (!current) return refuse('BIRTH_NOT_DECLARED', 'This account has declared no birth.');
    if (
      !isYoungerDeclaration(input.birth, { year: current.birth_year, month: current.birth_month })
    )
      return { ok: false, error: BIRTH_NOT_YOUNGER };
    const corrected = await trx
      .updateTable('game.birth_declarations')
      .set({ birth_year: input.birth.year, birth_month: input.birth.month, corrected_by: null })
      .where('user_id', '=', userId)
      .returning('corrected_at')
      .executeTakeFirstOrThrow();
    if (!corrected.corrected_at) throw new Error('The database did not date the correction');
    emit({ type: 'BirthCorrected', payload: { userId, by: 'account' } });
    return { ok: true, data: { correctedAt: corrected.corrected_at.toISOString() } };
  },
});
