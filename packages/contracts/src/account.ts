import { z } from 'zod';

/**
 * Dernier mois de naissance admis : le mois en cours au fuseau le plus avancé (UTC+14), où que soit le joueur. La base
 * garde la même borne ; les commandes comparent exactement, au fuseau du jeu.
 */
export function latestBirthMonth(now: Date = new Date()): { year: number; month: number } {
  const ahead = new Date(now.getTime() + 14 * 3_600_000);
  return { year: ahead.getUTCFullYear(), month: ahead.getUTCMonth() + 1 };
}
const isAfter = (a: { year: number; month: number }, b: { year: number; month: number }) =>
  a.year * 12 + a.month > b.year * 12 + b.month;

/**
 * Mois et année de naissance déclarés (docs/specs/18-indicateurs-risques-conformite.md, Conformité ; #750), et rien de
 * plus. Donnée personnelle : ni le journal des commandes, ni une réponse, ni un événement ne la portent.
 */
/** Première année de naissance admise : le choix de l'écran commence là. */
export const BIRTH_YEAR_MIN = 1900;
export const birthSchema = z
  .strictObject({
    year: z.number().int().min(BIRTH_YEAR_MIN).max(9999),
    month: z.number().int().min(1).max(12),
  })
  .refine((birth) => !isAfter(birth, latestBirthMonth()), 'A birth is not in the future.');
export type Birth = z.infer<typeof birthSchema>;

/**
 * Commande `account.correctBirth` (#750) : le compte corrige sa déclaration vers un âge plus jeune, c'est-à-dire une
 * naissance strictement plus tardive. Vers un âge plus grand, seule l'équipe la corrige (`admin.correctBirth`).
 */
export const accountCorrectBirthInputSchema = z.strictObject({ birth: birthSchema });
export type AccountCorrectBirthInput = z.infer<typeof accountCorrectBirthInputSchema>;
/** Ni le mois ni l'année : la réponse entre au journal des commandes. */
export const accountCorrectBirthOutputSchema = z.object({ correctedAt: z.iso.datetime() });
export type AccountCorrectBirthOutput = z.infer<typeof accountCorrectBirthOutputSchema>;
export const ACCOUNT_CORRECT_BIRTH_ERROR_CODES = [
  /** Compte d'avant #750, sans déclaration : il n'a rien à corriger. */
  'BIRTH_NOT_DECLARED',
  /** La naissance n'est pas plus tardive que celle déclarée : seule l'équipe vieillit une déclaration. */
  'BIRTH_NOT_YOUNGER',
  /** La naissance est postérieure au mois en cours, au fuseau du jeu. */
  'BIRTH_IN_FUTURE',
] as const;

/** Une déclaration a été corrigée, par le compte ou par l'équipe ; l'événement ne porte ni le mois ni l'année. */
export const birthCorrectedSchema = z.strictObject({
  type: z.literal('BirthCorrected'),
  payload: z.strictObject({ userId: z.uuid(), by: z.enum(['account', 'team']) }),
});
