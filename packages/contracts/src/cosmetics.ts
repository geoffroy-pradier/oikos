import { z } from 'zod';

/** Emplacement d'un cosmétique (#753) : un blason d'apparat remplace le blason, un cadre de profil l'entoure. */
export const cosmeticSlotSchema = z.enum(['blazon', 'frame']);

/**
 * Commande `profile.setCosmetic` (docs/specs/09-monetisation.md ; #753) : la maison du compte porte, à un emplacement,
 * un cosmétique dont le compte a le droit en cours, ou revient au dessin de la fondation (`null`). Le catalogue est
 * celui de la configuration (`COSMETIC_IDS`) ; un nom hors de lui, ou d'un autre emplacement, est refusé. Aucun effet
 * de jeu.
 */
export const profileSetCosmeticInputSchema = z.strictObject({
  slot: cosmeticSlotSchema,
  cosmetic: z
    .string()
    .regex(/^[a-z][a-z_]{0,31}$/)
    .nullable(),
});
export type ProfileSetCosmeticInput = z.infer<typeof profileSetCosmeticInputSchema>;
export const profileSetCosmeticOutputSchema = z.object({
  houseId: z.uuid(),
  slot: cosmeticSlotSchema,
  cosmetic: z.string().nullable(),
});
export type ProfileSetCosmeticOutput = z.infer<typeof profileSetCosmeticOutputSchema>;
export const PROFILE_SET_COSMETIC_ERROR_CODES = [
  /** Le compte n'a pas de maison. */
  'HOUSE_NOT_FOUND',
  /** Aucun cosmétique de ce nom à cet emplacement. */
  'UNKNOWN_COSMETIC',
  /** Le compte n'a pas, ou plus, le droit de ce cosmétique. */
  'NOT_OWNED',
] as const;

/** Une maison a changé le cosmétique d'un emplacement ; `null` : le dessin de la fondation. */
export const cosmeticChosenSchema = z.strictObject({
  type: z.literal('CosmeticChosen'),
  payload: z.strictObject({
    houseId: z.uuid(),
    slot: cosmeticSlotSchema,
    cosmetic: z.string().nullable(),
  }),
});
