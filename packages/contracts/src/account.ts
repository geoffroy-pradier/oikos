import { z } from 'zod';
import type { AdminRole } from './admin';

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
 * Commande `account.declareBirth` (#1319) : un compte sans déclaration (d'avant #750, ou qui n'a pas encore fondé de
 * maison) déclare son mois et son année de naissance, aux mêmes bornes qu'à la fondation. Une seule fois : ensuite, la
 * déclaration se corrige (`account.correctBirth`, `admin.correctBirth`).
 */
export const accountDeclareBirthInputSchema = z.strictObject({ birth: birthSchema });
export type AccountDeclareBirthInput = z.infer<typeof accountDeclareBirthInputSchema>;
/** Ni le mois ni l'année : la réponse entre au journal des commandes. */
export const accountDeclareBirthOutputSchema = z.object({ declaredAt: z.iso.datetime() });
export type AccountDeclareBirthOutput = z.infer<typeof accountDeclareBirthOutputSchema>;
export const ACCOUNT_DECLARE_BIRTH_ERROR_CODES = [
  /** Le compte a déjà une déclaration, de la fondation ou d'une déclaration précédente : elle se corrige. */
  'BIRTH_ALREADY_DECLARED',
  /** Le compte n'a pas l'âge minimal d'inscription (`AGE_RULES.minimumAge`) au jour de la commande. */
  'TOO_YOUNG',
  /** La naissance est postérieure au mois en cours, au fuseau du jeu. */
  'BIRTH_IN_FUTURE',
] as const;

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

/** Rôles qui vieillissent une déclaration (15.3 : le support tient la fiche joueur), jamais pour leur propre compte. */
export const BIRTH_CORRECTION_ROLES = ['super_admin', 'support'] as const satisfies AdminRole[];

/**
 * Commande d'Olympe `admin.correctBirth` (#750) : l'équipe corrige la déclaration d'un compte vers un âge plus grand,
 * c'est-à-dire une naissance strictement plus ancienne. Tracée au journal d'audit, sans le mois ni l'année.
 */
export const adminCorrectBirthInputSchema = z.strictObject({
  userId: z.uuid(),
  birth: birthSchema,
});
export type AdminCorrectBirthInput = z.infer<typeof adminCorrectBirthInputSchema>;
export const adminCorrectBirthOutputSchema = z.object({
  userId: z.uuid(),
  correctedAt: z.iso.datetime(),
});
export type AdminCorrectBirthOutput = z.infer<typeof adminCorrectBirthOutputSchema>;
export const ADMIN_CORRECT_BIRTH_ERROR_CODES = [
  'BIRTH_NOT_DECLARED',
  /** La naissance n'est pas plus ancienne que celle déclarée : le compte se rajeunit lui-même. */
  'BIRTH_NOT_OLDER',
  /** Un membre de l'équipe ne vieillit pas sa propre déclaration. */
  'SELF_CORRECTION',
] as const;

/** Un compte a déclaré sa naissance hors de la fondation (#1319) ; l'événement ne porte ni le mois ni l'année. */
export const birthDeclaredSchema = z.strictObject({
  type: z.literal('BirthDeclared'),
  payload: z.strictObject({ userId: z.uuid() }),
});

/** Une déclaration a été corrigée, par le compte ou par l'équipe ; l'événement ne porte ni le mois ni l'année. */
export const birthCorrectedSchema = z.strictObject({
  type: z.literal('BirthCorrected'),
  payload: z.strictObject({ userId: z.uuid(), by: z.enum(['account', 'team']) }),
});
