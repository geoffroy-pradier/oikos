import {
  ACCOUNT_CORRECT_BIRTH_ERROR_CODES,
  ACCOUNT_DECLARE_BIRTH_ERROR_CODES,
  ADMIN_CORRECT_BIRTH_ERROR_CODES,
  accountCorrectBirthInputSchema,
  accountCorrectBirthOutputSchema,
  accountDeclareBirthInputSchema,
  accountDeclareBirthOutputSchema,
  adminCorrectBirthInputSchema,
  adminCorrectBirthOutputSchema,
  BIRTH_CORRECTION_ROLES,
} from '@oikos/contracts';
import { AGE_RULES } from '@oikos/config';
import { hasCompletedYears, isYoungerDeclaration, localTime } from '@oikos/sim';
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

/** Refus d'une naissance postérieure au mois en cours, en commande comme en base. */
const BIRTH_IN_FUTURE = { code: 'BIRTH_IN_FUTURE', message: 'A birth is not in the future.' };

/**
 * Un compte sans déclaration de naissance en fait une (docs/specs/18-indicateurs-risques-conformite.md, Conformité ;
 * #1319) : un compte d'avant #750, ou qui n'a pas encore fondé de maison. Mêmes bornes qu'à la fondation (`house.create`),
 * au jour de la commande dans le fuseau du jeu. Une seule fois : une déclaration existante se corrige, elle ne se
 * remplace pas (`BIRTH_ALREADY_DECLARED`), sinon un compte se vieillirait lui-même. Ouverte même à un compte suspendu ou
 * exclu, comme la correction : déclarer sa donnée n'est pas jouer.
 */
export const accountDeclareBirth = defineCommand({
  name: 'account.declareBirth',
  input: accountDeclareBirthInputSchema,
  output: accountDeclareBirthOutputSchema,
  errors: ACCOUNT_DECLARE_BIRTH_ERROR_CODES,
  moderation: 'exempt',
  // Le mois et l'année n'entrent au journal ni en clair ni dans l'empreinte de l'entrée.
  personalFields: ['birth'],
  errorByConstraint: { birth_declarations_not_future: BIRTH_IN_FUTURE },
  async handler({ trx, userId, emit, config, now }, input) {
    const today = localTime(now, config.clock.timezone);
    // Postérieure au mois en cours, au jour de la commande dans le fuseau du jeu : pas encore née.
    if (isYoungerDeclaration(input.birth, today)) return { ok: false, error: BIRTH_IN_FUTURE };
    // Inscription à partir de quinze ans révolus, comme à la fondation (18, #750).
    if (!hasCompletedYears(input.birth, AGE_RULES.minimumAge, today))
      return refuse('TOO_YOUNG', 'This account is under the minimum age.');
    // La clé primaire fait foi sous concurrence : de deux déclarations simultanées, ou d'une déclaration et d'une
    // fondation, la seconde attend la première et n'insère rien.
    const declared = await trx
      .insertInto('game.birth_declarations')
      .values({ user_id: userId, birth_year: input.birth.year, birth_month: input.birth.month })
      .onConflict((conflict) => conflict.column('user_id').doNothing())
      .returning('declared_at')
      .executeTakeFirst();
    if (!declared)
      return refuse('BIRTH_ALREADY_DECLARED', 'This account has already declared a birth.');
    emit({ type: 'BirthDeclared', payload: { userId } });
    return { ok: true, data: { declaredAt: declared.declared_at.toISOString() } };
  },
});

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
    birth_declarations_not_future: BIRTH_IN_FUTURE,
  },
  async handler({ trx, userId, emit, config, now }, input) {
    // Postérieure au mois en cours, au jour de la commande dans le fuseau du jeu : pas encore née.
    if (isYoungerDeclaration(input.birth, localTime(now, config.clock.timezone)))
      return { ok: false, error: BIRTH_IN_FUTURE };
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

/**
 * L'équipe corrige la déclaration d'un compte vers un âge plus grand (#750), sur sa demande écrite au support, sans
 * aucune pièce d'identité : une commande d'Olympe, tracée au journal d'audit (compte visé, instant, issue), sans le mois
 * ni l'année. Un refus `BIRTH_NOT_OLDER` apprend à l'équipe que la déclaration n'est pas plus tardive que la valeur
 * proposée : chaque essai est donc tracé avec son compte visé. Jamais pour son propre compte ; la base le garde aussi.
 */
export const adminCorrectBirth = defineCommand({
  name: 'admin.correctBirth',
  admin: BIRTH_CORRECTION_ROLES,
  input: adminCorrectBirthInputSchema,
  output: adminCorrectBirthOutputSchema,
  errors: ADMIN_CORRECT_BIRTH_ERROR_CODES,
  personalFields: ['birth'],
  async handler({ trx, userId, emit }, input) {
    if (input.userId === userId)
      return refuse('SELF_CORRECTION', 'The team does not correct its own declarations.');
    const current = await trx
      .selectFrom('game.birth_declarations')
      .select(['birth_year', 'birth_month'])
      .where('user_id', '=', input.userId)
      .forUpdate()
      .executeTakeFirst();
    if (!current) return refuse('BIRTH_NOT_DECLARED', 'This account has declared no birth.');
    if (
      !isYoungerDeclaration({ year: current.birth_year, month: current.birth_month }, input.birth)
    )
      return refuse('BIRTH_NOT_OLDER', 'The account itself declares a later birth.');
    const corrected = await trx
      .updateTable('game.birth_declarations')
      .set({ birth_year: input.birth.year, birth_month: input.birth.month, corrected_by: userId })
      .where('user_id', '=', input.userId)
      .returning('corrected_at')
      .executeTakeFirstOrThrow();
    if (!corrected.corrected_at) throw new Error('The database did not date the correction');
    emit({ type: 'BirthCorrected', payload: { userId: input.userId, by: 'team' } });
    return {
      ok: true,
      data: { userId: input.userId, correctedAt: corrected.corrected_at.toISOString() },
    };
  },
});
