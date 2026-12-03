import { z } from 'zod';

/** Fournisseurs de paiement connus, ceux de la contrainte `shop_orders_provider` (ADR 0015). */
export const PAYMENT_PROVIDERS = ['fake'] as const;
export type PaymentProviderName = (typeof PAYMENT_PROVIDERS)[number];

/** Une commande à payer : son identifiant, l'offre et le montant en centimes d'euro. */
export interface CheckoutRequest {
  orderId: string;
  offerId: string;
  amountCents: number;
}

/**
 * Avis du fournisseur sur une commande : payée (`payment.succeeded`) ou en échec (`payment.failed`) ; sur un abonnement,
 * renouvelé pour une période (`renewal.succeeded`) ou dont le renouvellement a échoué (`renewal.failed`, #752) ;
 * remboursée en entier (`payment.refunded`, #754), au montant de la commande. Son identifiant est celui de l'avis chez le fournisseur : un avis rejoué porte le même.
 */
export const paymentNoticeSchema = z.strictObject({
  id: z.string().regex(/^[A-Za-z0-9_-]{1,255}$/),
  kind: z.enum([
    'payment.succeeded',
    'payment.failed',
    'renewal.succeeded',
    'renewal.failed',
    'payment.refunded',
  ]),
  orderId: z.uuid(),
  amountCents: z.number().int().min(1).max(100_000),
  currency: z.literal('EUR'),
});
export type PaymentNotice = z.infer<typeof paymentNoticeSchema>;

/** Avis vérifié, ou refusé : signature absente, fausse ou périmée, ou avis signé mais illisible. */
export type NoticeVerification =
  { ok: true; notice: PaymentNotice } | { ok: false; reason: 'bad_signature' | 'malformed' };

/**
 * Interface d'un fournisseur de paiement (ADR 0015) : l'API de jeu seule l'appelle. Elle ouvre la page de paiement
 * d'une commande et authentifie les avis que le fournisseur envoie, sans rien écrire : la base n'est touchée que par
 * l'API, qui accorde les droits dans sa propre transaction.
 */
export interface PaymentProvider {
  readonly name: PaymentProviderName;
  /**
   * Adresse de la page de paiement de la commande. Redemandée pour une commande encore ouverte (`shop.checkout` reprend
   * la commande ouverte de la même offre, #1317) : le fournisseur rend la même page, ou une page qui remplace la
   * précédente, jamais deux pages payables pour une commande.
   */
  checkoutUrl(request: CheckoutRequest): Promise<string>;
  /** Vérifie un avis reçu (corps brut, en-tête de signature) à l'instant donné. Ne lève jamais. */
  verifyNotice(body: string, signature: string | undefined, now: Date): NoticeVerification;
  /** En-tête HTTP qui porte la signature d'un avis. */
  readonly signatureHeader: string;
  /**
   * Résilie chez le fournisseur l'abonnement d'une commande (#752) : il n'envoie plus de renouvellement. Appelée dans
   * la transaction de `shop.cancelSubscription`, qu'un échec annule ; une résiliation répétée ne doit pas échouer.
   */
  cancelSubscription(orderId: string): Promise<void>;
  /**
   * Demande au fournisseur le remboursement entier d'une commande payée (#754), qui arrête aussi les renouvellements
   * d'un abonnement. Appelée dans la transaction de `admin.refundOrder`, qu'un échec annule ; le fournisseur envoie
   * ensuite l'avis `payment.refunded`, qui seul retire les droits. Ne doit pas attendre cet avis. Idempotente, clé
   * `orderId` : une demande répétée pour la même commande (transaction annulée puis rejouée) ne rembourse pas deux fois
   * et ne doit pas échouer, comme `cancelSubscription`.
   */
  refundOrder(request: { orderId: string; amountCents: number }): Promise<void>;
}
