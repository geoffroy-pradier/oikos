import { AGE_RULES } from '@oikos/config';
import {
  SHOP_CHECKOUT_ERROR_CODES,
  shopCheckoutInputSchema,
  shopCheckoutOutputSchema,
} from '@oikos/contracts';
import { isAdult, localTime } from '@oikos/sim';
import { defineCommand, type CommandResult } from '../registry';

const refuse = (code: (typeof SHOP_CHECKOUT_ERROR_CODES)[number], message: string) =>
  ({ ok: false, error: { code, message } }) satisfies CommandResult<never>;

/**
 * Le compte ouvre une commande d'une offre de la boutique (docs/specs/09-monetisation.md ; ADR 0015 ; #751), au prix qu'il
 * a vu, et reçoit l'adresse de la page de paiement du fournisseur. Achats réservés aux comptes majeurs au jour de la
 * commande, dans le fuseau du jeu ; un compte sans déclaration de naissance ne l'est pas (`ADULTS_ONLY`). La commande
 * fige le prix, les droits et la durée de l'offre : l'avis du fournisseur accordera ce qu'elle a vendu. Rien n'est écrit
 * au grand livre ni au journal des stocks : on paie en euros, hors du jeu.
 */
export const shopCheckout = defineCommand({
  name: 'shop.checkout',
  input: shopCheckoutInputSchema,
  output: shopCheckoutOutputSchema,
  errors: SHOP_CHECKOUT_ERROR_CODES,
  async handler({ trx, userId, emit, config, now, settings }, input) {
    const provider = settings.payments;
    if (!provider) return refuse('SHOP_CLOSED', 'No payment provider is configured.');
    // Âge relu à chaque achat, quelle que soit l'offre : la déclaration a pu être corrigée depuis le dernier.
    const birth = await trx
      .selectFrom('game.birth_declarations')
      .select(['birth_year as year', 'birth_month as month'])
      .where('user_id', '=', userId)
      .executeTakeFirst();
    if (!isAdult(birth ?? null, localTime(now, config.clock.timezone), AGE_RULES.adultAge))
      return refuse('ADULTS_ONLY', 'Purchases are reserved to adult accounts.');
    const offer = config.shop?.offers.find((candidate) => candidate.id === input.offerId);
    if (!offer) return refuse('OFFER_NOT_FOUND', 'Unknown offer.');
    if (offer.priceCents !== input.priceCents)
      return refuse('PRICE_CHANGED', 'The price of this offer has changed.');
    const order = await trx
      .insertInto('game.shop_orders')
      .values({
        user_id: userId,
        offer_id: offer.id,
        price_cents: offer.priceCents,
        grants: [...offer.grants],
        duration_days: offer.durationDays,
        provider: provider.name,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    const checkoutUrl = await provider.checkoutUrl({
      orderId: order.id,
      offerId: offer.id,
      amountCents: offer.priceCents,
    });
    emit({
      type: 'ShopOrderOpened',
      payload: { orderId: order.id, userId, offerId: offer.id, priceCents: offer.priceCents },
    });
    return { ok: true, data: { orderId: order.id, checkoutUrl } };
  },
});
