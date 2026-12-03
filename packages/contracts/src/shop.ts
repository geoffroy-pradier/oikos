import { z } from 'zod';
import type { AdminRole } from './admin';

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
/**
 * La commande ouverte et l'adresse de la page de paiement du fournisseur. Une commande encore ouverte de la même offre,
 * aux mêmes conditions, est rendue au lieu d'en ouvrir une autre (#1317) : une page abandonnée se reprend.
 */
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
   * `public.my_birth`, vide, et dit d'écrire au support (la saisie d'une naissance manquante attend #1319).
   */
  'ADULTS_ONLY',
  /** Aucune offre de ce nom dans la configuration en vigueur. */
  'OFFER_NOT_FOUND',
  /** Le prix de l'offre n'est plus celui que le joueur a vu. */
  'PRICE_CHANGED',
  /** Chaque droit sans fin de l'offre court déjà pour le compte (#1317) : l'acheter encore n'apporterait rien. */
  'ALREADY_OWNED',
  /**
   * Un abonnement payé et non résilié du même droit court encore (#1317) : une seconde souscription ferait payer deux
   * fois chez le fournisseur. Résilié, il laisse souscrire de nouveau, et les périodes se suivent (#752).
   */
  'ALREADY_SUBSCRIBED',
] as const;

/**
 * Un montant de la boutique en centimes d'euro entiers. Bornes reprises de `packages/config/src/shop.ts`
 * (`shopOfferSchema.priceCents`, `shopSchema.donation`) : à changer avec elles.
 */
const shopCentsSchema = z.number().int().min(1).max(100_000);

/**
 * Une offre en vente, lue dans `public.shop_rules` (#1398) : son identifiant, son prix en centimes d'euro, les droits
 * qu'elle accorde et la durée de l'abonnement en jours, nulle pour un droit sans fin. Objet souple : une clé ajoutée
 * plus tard par la base est ignorée par un client ancien (ADR 0006).
 */
export const shopRulesOfferSchema = z.object({
  id: shopOfferIdSchema,
  priceCents: shopCentsSchema,
  // La liste fermée des droits est `SHOP_ENTITLEMENTS` (packages/config/src/shop.ts) ; seule la forme d'un nom est
  // vérifiée ici, comme dans `entitlementGrantedSchema`, pour qu'un client ancien lise encore un droit ajouté depuis.
  grants: z.array(z.string().regex(/^[a-z][a-z_]{0,31}$/)).min(1),
  // Bornes de `shopOfferSchema.durationDays` (packages/config/src/shop.ts) : à changer avec elles.
  durationDays: z.number().int().min(1).max(366).nullable(),
});
export type ShopRulesOffer = z.infer<typeof shopRulesOfferSchema>;

/**
 * Ligne de `public.shop_rules` (docs/specs/09-monetisation.md ; 12-modele-donnees.md ; #1398), lisible par tout joueur
 * connecté : les offres de la configuration en vigueur, dans son ordre (liste vide : rien en vente), et les bornes du
 * don à la cité en centimes d'euro, toutes deux nulles quand le don est fermé (`DONATION_CLOSED`). Aucune ligne sans
 * configuration en vigueur. Le prix lu est celui que `shop.checkout` attend (`PRICE_CHANGED` s'il a changé depuis).
 */
export const shopRulesRowSchema = z
  .object({
    offers: z.array(shopRulesOfferSchema),
    donation_min_cents: shopCentsSchema.nullable(),
    donation_max_cents: shopCentsSchema.nullable(),
  })
  .refine(
    (row) =>
      row.donation_min_cents === null || row.donation_max_cents === null
        ? row.donation_min_cents === row.donation_max_cents
        : row.donation_min_cents <= row.donation_max_cents,
    {
      path: ['donation_max_cents'],
      message: 'both bounds or none, the upper one not below the lower one',
    },
  );
export type ShopRulesRow = z.infer<typeof shopRulesRowSchema>;
/** Colonnes de `public.shop_rules`, dans l'ordre de la vue : la liste à passer à la lecture. */
export const SHOP_RULES_COLUMNS = ['offers', 'donation_min_cents', 'donation_max_cents'] as const;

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

/**
 * Rôles du module Boutique d'Olympe (15.3, #754) : ses lectures et le remboursement. Le support tient la fiche joueur ;
 * aucun autre rôle ne lit les achats d'un compte.
 */
export const SHOP_ROLES = ['super_admin', 'support'] as const satisfies AdminRole[];

/**
 * Commande d'Olympe `admin.refundOrder` (#754) : l'équipe demande au fournisseur le remboursement entier d'une commande
 * payée, avec un motif, tracé au journal d'audit. Rien ne change encore : l'avis de remboursement du fournisseur retire
 * les droits.
 */
/** Longueur maximale du motif d'un remboursement, celle de la contrainte `shop_refunds_reason`. */
export const REFUND_REASON_MAX_CHARS = 500;
export const adminRefundOrderInputSchema = z.strictObject({
  orderId: z.uuid(),
  reason: z.string().trim().min(1).max(REFUND_REASON_MAX_CHARS),
});
export type AdminRefundOrderInput = z.infer<typeof adminRefundOrderInputSchema>;
export const adminRefundOrderOutputSchema = z.object({
  orderId: z.uuid(),
  requestedAt: z.iso.datetime(),
});
export type AdminRefundOrderOutput = z.infer<typeof adminRefundOrderOutputSchema>;
export const ADMIN_REFUND_ORDER_ERROR_CODES = [
  /** Aucun fournisseur de paiement n'est configuré : le remboursement ne peut pas lui être demandé. */
  'SHOP_CLOSED',
  'ORDER_NOT_FOUND',
  /** La commande est ouverte ou en échec : rien n'a été encaissé. */
  'ORDER_NOT_PAID',
  'ALREADY_REFUNDED',
  /** Un remboursement de cette commande est déjà demandé, en attente de l'avis du fournisseur. */
  'REFUND_REQUESTED',
  /** Un membre de l'équipe ne rembourse pas ses propres commandes. */
  'SELF_REFUND',
] as const;

/** L'équipe a demandé au fournisseur le remboursement d'une commande payée (#754). */
export const shopRefundRequestedSchema = z.strictObject({
  type: z.literal('ShopRefundRequested'),
  payload: z.strictObject({ orderId: z.uuid(), userId: z.uuid() }),
});
