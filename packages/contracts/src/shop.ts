import { z } from 'zod';

/** Identifiant d'une offre de la boutique (`shop.offers`, configuration). */
export const shopOfferIdSchema = z.string().regex(/^[a-z][a-z0-9_]{0,31}$/);

/**
 * Commande `shop.checkout` (docs/specs/09-monetisation.md ; #751) : le compte ouvre une commande d'une offre, au prix
 * qu'il a vu, en centimes d'euro. Un prix qui a changé depuis est refusé : le joueur ne paie jamais un autre montant que
 * celui affiché.
 */
export const shopCheckoutInputSchema = z.strictObject({
  offerId: shopOfferIdSchema,
  priceCents: z.number().int().min(1).max(100_000),
});
export type ShopCheckoutInput = z.infer<typeof shopCheckoutInputSchema>;
/** La commande ouverte et l'adresse de la page de paiement du fournisseur. */
export const shopCheckoutOutputSchema = z.object({
  orderId: z.uuid(),
  checkoutUrl: z.url({ protocol: /^https?$/ }),
});
export type ShopCheckoutOutput = z.infer<typeof shopCheckoutOutputSchema>;
export const SHOP_CHECKOUT_ERROR_CODES = [
  /** Aucun fournisseur de paiement n'est configuré : la boutique est fermée. */
  'SHOP_CLOSED',
  /**
   * Le compte n'a pas 18 ans révolus d'après sa déclaration, ou n'en a pas (compte d'avant #750) : l'écran lit alors
   * `public.my_birth`, vide, et l'invite à déclarer sa naissance dans les Réglages (#1227).
   */
  'ADULTS_ONLY',
  /** Aucune offre de ce nom dans la configuration en vigueur. */
  'OFFER_NOT_FOUND',
  /** Le prix de l'offre n'est plus celui que le joueur a vu. */
  'PRICE_CHANGED',
] as const;

/** Une commande de la boutique a été ouverte, en attente de l'avis du fournisseur. */
export const shopOrderOpenedSchema = z.strictObject({
  type: z.literal('ShopOrderOpened'),
  payload: z.strictObject({
    orderId: z.uuid(),
    userId: z.uuid(),
    offerId: shopOfferIdSchema,
    priceCents: z.number().int().positive(),
  }),
});

/** L'avis du fournisseur a réglé une commande : payée ou en échec. Une fois par commande. */
export const shopOrderSettledSchema = z.strictObject({
  type: z.literal('ShopOrderSettled'),
  payload: z.strictObject({
    orderId: z.uuid(),
    userId: z.uuid(),
    status: z.enum(['paid', 'failed']),
  }),
});

/** Un droit a été accordé par une commande payée ; sans fin, `endsAt` est nul. */
export const entitlementGrantedSchema = z.strictObject({
  type: z.literal('EntitlementGranted'),
  payload: z.strictObject({
    userId: z.uuid(),
    orderId: z.uuid(),
    entitlement: z.string().regex(/^[a-z][a-z_]{0,31}$/),
    startsAt: z.iso.datetime(),
    endsAt: z.iso.datetime().nullable(),
  }),
});

/** Le renouvellement d'un abonnement a échoué (#752) : le droit finit à la fin de la période payée. */
export const subscriptionRenewalFailedSchema = z.strictObject({
  type: z.literal('SubscriptionRenewalFailed'),
  payload: z.strictObject({ orderId: z.uuid(), userId: z.uuid() }),
});
