import {
  ADMIN_REFUND_ORDER_ERROR_CODES,
  adminRefundOrderInputSchema,
  adminRefundOrderOutputSchema,
  SHOP_ROLES,
} from '@oikos/contracts';
import { defineCommand, type CommandResult } from '../registry';

const refuse = (code: (typeof ADMIN_REFUND_ORDER_ERROR_CODES)[number], message: string) =>
  ({ ok: false, error: { code, message } }) satisfies CommandResult<never>;
const REFUND_REQUESTED = {
  code: 'REFUND_REQUESTED',
  message: 'A refund of this order is already requested.',
};

/**
 * L'équipe demande au fournisseur le remboursement entier d'une commande payée (docs/specs/15-back-office-olympe.md,
 * module Boutique ; #754), réservé au super-administrateur et au support, jamais pour ses propres commandes. La commande
 * verrouillée, la demande est gardée avec son motif, puis portée au fournisseur dans la même transaction : un refus du
 * fournisseur annule tout. Rien d'autre ne change ici : l'avis `payment.refunded` du fournisseur retire les droits
 * (`applyPaymentNotice`). Tracée au journal d'audit, motif compris.
 */
export const adminRefundOrder = defineCommand({
  name: 'admin.refundOrder',
  admin: SHOP_ROLES,
  input: adminRefundOrderInputSchema,
  output: adminRefundOrderOutputSchema,
  errors: ADMIN_REFUND_ORDER_ERROR_CODES,
  async handler({ trx, userId, emit, settings }, input) {
    const provider = settings.payments;
    if (!provider) return refuse('SHOP_CLOSED', 'No payment provider is configured.');
    // Le verrou ordonne la demande et les avis de la même commande (`applyPaymentNotice`).
    const order = await trx
      .selectFrom('game.shop_orders')
      .select(['id', 'user_id', 'status', 'price_cents', 'provider'])
      .where('id', '=', input.orderId)
      .forUpdate()
      .executeTakeFirst();
    if (!order || order.provider !== provider.name)
      return refuse('ORDER_NOT_FOUND', 'No such order.');
    if (order.user_id === userId)
      return refuse('SELF_REFUND', 'The team does not refund its own orders.');
    if (order.status === 'refunded') return refuse('ALREADY_REFUNDED', 'Already refunded.');
    if (order.status !== 'paid') return refuse('ORDER_NOT_PAID', 'Nothing was paid.');
    const requested = await trx
      .insertInto('game.shop_refunds')
      .values({ order_id: order.id, requested_by: userId, reason: input.reason })
      // Deux demandes simultanées : la seconde attend le verrou de la commande, puis voit la première.
      .onConflict((conflict) => conflict.column('order_id').doNothing())
      .returning('requested_at')
      .executeTakeFirst();
    if (!requested) return { ok: false, error: REFUND_REQUESTED };
    await provider.refundOrder({ orderId: order.id, amountCents: order.price_cents });
    emit({ type: 'ShopRefundRequested', payload: { orderId: order.id, userId: order.user_id } });
    return {
      ok: true,
      data: { orderId: order.id, requestedAt: requested.requested_at.toISOString() },
    };
  },
});
