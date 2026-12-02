import { z } from 'zod';
import { COSMETIC_IDS, isCosmetic } from './cosmetics';

/**
 * Droits que la boutique accorde (docs/specs/09-monetisation.md ; #751), liste fermée que la base reprend
 * (`entitlements_entitlement`) : aucun ne touche le grand livre, le journal des stocks ni une valeur d'équilibrage.
 * `patron` : l'abonnement Mécène, dont #752 livre le contenu ; puis les cosmétiques (`COSMETIC_IDS`, #753).
 */
export const SHOP_ENTITLEMENTS = ['patron', ...COSMETIC_IDS] as const;
export type ShopEntitlement = (typeof SHOP_ENTITLEMENTS)[number];

/** Droits qui ne s'accordent que pour une durée : une offre qui en accorde un a une durée d'abonnement. */
export const SHOP_SUBSCRIPTION_ENTITLEMENTS: readonly ShopEntitlement[] = ['patron'];

/**
 * Une offre : un prix en centimes d'euro, les droits qu'elle accorde, tous et chacun une fois, et la durée de
 * l'abonnement en jours (nulle : un droit sans fin). Objet strict : aucune clé de tirage, de chance ou de lot n'est
 * admise, et une offre accorde toujours exactement sa liste : aucun tirage au hasard payant (9).
 */
/** Offre des commandes de don à la cité (#753), sans droit ni durée : la seule que la base admet sans droit. */
export const DONATION_OFFER_ID = 'city_donation';

export const shopOfferSchema = z
  .strictObject({
    id: z
      .string()
      .regex(/^[a-z][a-z0-9_]{0,31}$/)
      .refine((id) => id !== DONATION_OFFER_ID, 'reserved for donations'),
    priceCents: z.number().int().min(1).max(100_000),
    grants: z
      .array(z.enum(SHOP_ENTITLEMENTS))
      .min(1)
      .max(SHOP_ENTITLEMENTS.length)
      .refine((grants) => new Set(grants).size === grants.length, 'each entitlement appears once'),
    durationDays: z.number().int().min(1).max(366).nullable(),
  })
  .refine(
    (offer) =>
      offer.durationDays !== null ||
      !offer.grants.some((grant) => SHOP_SUBSCRIPTION_ENTITLEMENTS.includes(grant)),
    { path: ['durationDays'], message: 'a subscription has a duration' },
  )
  // Un cosmétique est sans fin (#753) : son droit ne s'éteint pas sous un dessin choisi.
  .refine((offer) => offer.durationDays === null || !offer.grants.some(isCosmetic), {
    path: ['durationDays'],
    message: 'a cosmetic has no duration',
  });
export type ShopOffer = z.infer<typeof shopOfferSchema>;

/**
 * Boutique (9, #751) : les offres en vente, chacune une fois. `patronAiQuotaBps` (#752) relève, en points de base, les
 * quotas d'IA par maison et par jour d'un compte Mécène (8.4) ; jamais en dessous de 10 000, qui les laisse tels quels,
 * valeur d'une version publiée avant lui. `donation` (#753) borne, en centimes d'euro, le montant libre d'un don à la
 * cité ; absente, comme dans une version publiée avant lui, le don est fermé.
 */
export const shopSchema = z.strictObject({
  patronAiQuotaBps: z.number().int().min(10_000).max(100_000).default(10_000),
  offers: z
    .array(shopOfferSchema)
    .max(50)
    .refine(
      (offers) => new Set(offers.map((offer) => offer.id)).size === offers.length,
      'each offer appears once',
    ),
  donation: z
    .strictObject({
      minCents: z.number().int().min(1).max(100_000),
      maxCents: z.number().int().min(1).max(100_000),
    })
    .refine((bounds) => bounds.minCents <= bounds.maxCents, {
      path: ['maxCents'],
      message: 'the upper bound is not below the lower one',
    })
    .optional(),
});
export type ShopRules = z.infer<typeof shopSchema>;
