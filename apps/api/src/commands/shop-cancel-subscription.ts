import {
  SHOP_CANCEL_SUBSCRIPTION_ERROR_CODES,
  shopCancelSubscriptionInputSchema,
  shopCancelSubscriptionOutputSchema,
} from '@oikos/contracts';
import { sql } from 'kysely';
import { defineCommand, type CommandResult } from '../registry';

const refuse = (code: (typeof SHOP_CANCEL_SUBSCRIPTION_ERROR_CODES)[number], message: string) =>
  ({ ok: false, error: { code, message } }) satisfies CommandResult<never>;

/**
 * Le compte résilie ses abonnements (docs/specs/09-monetisation.md ; #752) : chaque commande payée d'une offre à durée,
 * non encore résiliée, verrouillée, est résiliée en base, datée par elle, puis chez le fournisseur, dans la même
 * transaction : un refus du fournisseur annule tout. Le droit court jusqu'à la fin de la période payée ; un avis de
 * renouvellement arrivé ensuite est ignoré. Résilier tous les abonnements du compte, et non un seul : leurs périodes
 * se suivent en un seul droit (#752). Exempte de sanction (13). Rien au grand livre ni au journal des stocks.
 */
export const shopCancelSubscription = defineCommand({
  name: 'shop.cancelSubscription',
  input: shopCancelSubscriptionInputSchema,
  output: shopCancelSubscriptionOutputSchema,
  errors: SHOP_CANCEL_SUBSCRIPTION_ERROR_CODES,
  // Un compte suspendu ou exclu doit pouvoir cesser de payer.
  moderation: 'exempt',
  async handler({ trx, userId, emit, settings }) {
    const provider = settings.payments;
    if (!provider) return refuse('SHOP_CLOSED', 'No payment provider is configured.');
    // Le verrou ordonne la résiliation et les avis de renouvellement de la même commande (`applyPaymentNotice`).
    const running = await trx
      .selectFrom('game.shop_orders')
      .select('id')
      .where('user_id', '=', userId)
      .where('status', '=', 'paid')
      .where('duration_days', 'is not', null)
      .where('cancelled_at', 'is', null)
      .orderBy('id')
      .forUpdate()
      .execute();
    if (running.length === 0) return refuse('NO_SUBSCRIPTION', 'No running subscription.');
    await trx
      .updateTable('game.shop_orders')
      .set({ cancelled_at: sql<Date>`now()` })
      .where(
        'id',
        'in',
        running.map((order) => order.id),
      )
      .execute();
    const { ends_at: endsAt } = await trx
      .selectFrom('game.entitlements')
      .select((eb) => eb.fn.max('ends_at').as('ends_at'))
      .where('user_id', '=', userId)
      .where('entitlement', '=', 'patron')
      .executeTakeFirstOrThrow();
    const until = endsAt === null ? null : new Date(endsAt).toISOString();
    for (const { id } of running) {
      await provider.cancelSubscription(id);
      emit({ type: 'SubscriptionCancelled', payload: { orderId: id, userId, endsAt: until } });
    }
    return { ok: true, data: { endsAt: until } };
  },
});
