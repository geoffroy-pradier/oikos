import { z } from 'zod';

/**
 * Lecture `GET /api/admin/shop` du module Boutique d'Olympe (docs/specs/15-back-office-olympe.md, 15.1 ; #754) :
 * commandes, abonnements, remboursements et droits accordés, filtrables par compte (`?userId=`). Le schéma choisit
 * les champs rendus : l'API passe sa réponse par lui. Montants en centimes d'euro.
 */
export const adminShopOrderSchema = z.object({
  id: z.uuid(),
  userId: z.uuid(),
  offerId: z.string(),
  priceCents: z.number().int().positive(),
  status: z.enum(['open', 'paid', 'failed', 'refunded']),
  /** Offre à durée : un abonnement, qui se renouvelle tant qu'il n'est pas résilié. */
  subscription: z.boolean(),
  createdAt: z.iso.datetime(),
  settledAt: z.iso.datetime().nullable(),
  cancelledAt: z.iso.datetime().nullable(),
  refundedAt: z.iso.datetime().nullable(),
  /** Remboursement demandé d'Olympe, en attente de l'avis du fournisseur ou déjà appliqué ; nul sans demande. */
  refund: z
    .object({
      /** Nul : l'auteur de la demande a effacé son compte. */
      requestedBy: z.uuid().nullable(),
      reason: z.string(),
      requestedAt: z.iso.datetime(),
    })
    .nullable(),
});
export type AdminShopOrder = z.infer<typeof adminShopOrderSchema>;

/** Une période de droit accordée par une commande ; fin nulle : sans fin. */
export const adminEntitlementSchema = z.object({
  userId: z.uuid(),
  entitlement: z.string(),
  orderId: z.uuid(),
  startsAt: z.iso.datetime(),
  endsAt: z.iso.datetime().nullable(),
  /** Retrait par le remboursement de la commande ; nul : le droit n'est pas retiré. */
  revokedAt: z.iso.datetime().nullable(),
});
export type AdminEntitlement = z.infer<typeof adminEntitlementSchema>;

/**
 * Avis d'argent encaissé ou rendu que la boutique n'a pas appliqués (gardés `ignored`) : commande inconnue ou effacée
 * avec son compte, déjà réglée, résiliée, d'un autre montant. Le support les règle chez le fournisseur, par
 * l'identifiant de l'avis.
 */
export const adminUnappliedNoticeSchema = z.object({
  noticeId: z.string(),
  kind: z.enum(['payment.succeeded', 'renewal.succeeded', 'payment.refunded']),
  /** Nulle : commande inconnue, ou effacée avec son compte. */
  orderId: z.uuid().nullable(),
  receivedAt: z.iso.datetime(),
});
export type AdminUnappliedNotice = z.infer<typeof adminUnappliedNoticeSchema>;

export const adminShopDataSchema = z.object({
  /** Compte filtré, ou nul : toutes les commandes. */
  userId: z.uuid().nullable(),
  /** Des plus récentes aux plus anciennes, au plus `limit`. */
  orders: z.array(adminShopOrderSchema),
  /** Les périodes de droit des commandes rendues, dans l'ordre de leur début. */
  entitlements: z.array(adminEntitlementSchema),
  /** Des plus récents aux plus anciens, au plus `limit` ; filtrés par compte, sans les avis sans commande. */
  unappliedNotices: z.array(adminUnappliedNoticeSchema),
  limit: z.number().int().positive(),
});
export type AdminShopData = z.infer<typeof adminShopDataSchema>;
