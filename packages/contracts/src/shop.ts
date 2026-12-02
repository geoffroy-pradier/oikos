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

/**
 * Commande `shop.cancelSubscription` (#752) : le compte résilie ses abonnements payés, chez le fournisseur et en base.
 * Le droit court jusqu'à la fin de la période payée, qu'elle rend ; aucun renouvellement ne le prolonge plus.
 */
export const shopCancelSubscriptionInputSchema = z.strictObject({});
export type ShopCancelSubscriptionInput = z.infer<typeof shopCancelSubscriptionInputSchema>;
/** Fin du droit Mécène, après la dernière période payée ; nulle s'il n'en a aucune. */
export const shopCancelSubscriptionOutputSchema = z.object({ endsAt: z.iso.datetime().nullable() });
export type ShopCancelSubscriptionOutput = z.infer<typeof shopCancelSubscriptionOutputSchema>;
export const SHOP_CANCEL_SUBSCRIPTION_ERROR_CODES = [
  /** Aucun fournisseur de paiement n'est configuré : la résiliation ne peut pas lui être portée. */
  'SHOP_CLOSED',
  /** Le compte n'a aucun abonnement payé et non résilié. */
  'NO_SUBSCRIPTION',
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

/** Un abonnement a été résilié (#752) : son droit court jusqu'à `endsAt`, la fin de la période payée. */
export const subscriptionCancelledSchema = z.strictObject({
  type: z.literal('SubscriptionCancelled'),
  payload: z.strictObject({
    orderId: z.uuid(),
    userId: z.uuid(),
    endsAt: z.iso.datetime().nullable(),
  }),
});

/**
 * L'avis du fournisseur a remboursé une commande payée (#754), une fois : ses périodes de droit sont retirées, le
 * cosmétique choisi d'un droit retiré est vidé, l'ornement d'un don est retiré de la cité. `revoked` : les droits
 * retirés, sans doublon, dans l'ordre alphabétique.
 */
export const shopOrderRefundedSchema = z.strictObject({
  type: z.literal('ShopOrderRefunded'),
  payload: z.strictObject({
    orderId: z.uuid(),
    userId: z.uuid(),
    revoked: z.array(z.string().regex(/^[a-z][a-z_]{0,31}$/)),
  }),
});
