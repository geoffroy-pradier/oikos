import { AGE_RULES } from '@oikos/config';
import {
  DONATION_OFFER_ID,
  SHOP_DONATE_ERROR_CODES,
  shopDonateInputSchema,
  shopDonateOutputSchema,
} from '@oikos/contracts';
import { accountHouseId } from '@oikos/operations';
import { isAdult, localTime } from '@oikos/sim';
import { defineCommand, type CommandResult } from '../registry';

const refuse = (code: (typeof SHOP_DONATE_ERROR_CODES)[number], message: string) =>
  ({ ok: false, error: { code, message } }) satisfies CommandResult<never>;

/**
 * Le compte ouvre un don à la cité de sa maison (docs/specs/09-monetisation.md ; #753) : une commande de la boutique au
 * montant libre, entre les bornes de la configuration, sans droit, qui réserve dans la même transaction un ornement
 * signé du nom de la maison ou anonyme. L'avis du fournisseur qui paie le don pose l'ornement. Comme tout achat, réservé
 * aux comptes majeurs au jour du don. Rien n'est écrit au grand livre, au journal des stocks, ni à la Timè, la Charis ou
 * l'Hybris : on paie en euros, hors du jeu, un dessin.
 */
export const shopDonate = defineCommand({
  name: 'shop.donate',
  input: shopDonateInputSchema,
  output: shopDonateOutputSchema,
  errors: SHOP_DONATE_ERROR_CODES,
  async handler({ trx, userId, emit, config, now, settings }, input) {
    const provider = settings.payments;
    if (!provider) return refuse('SHOP_CLOSED', 'No payment provider is configured.');
    const birth = await trx
      .selectFrom('game.birth_declarations')
      .select(['birth_year as year', 'birth_month as month'])
      .where('user_id', '=', userId)
      .executeTakeFirst();
    if (!isAdult(birth ?? null, localTime(now, config.clock.timezone), AGE_RULES.adultAge))
      return refuse('ADULTS_ONLY', 'Purchases are reserved to adult accounts.');
    const bounds = config.shop?.donation;
    if (!bounds) return refuse('DONATION_CLOSED', 'Donations are closed.');
    if (input.amountCents < bounds.minCents || input.amountCents > bounds.maxCents)
      return refuse('AMOUNT_OUT_OF_BOUNDS', 'The amount is outside the allowed bounds.');
    const house = await trx
      .selectFrom('game.houses as h')
      .innerJoin('game.citizenships as c', 'c.house_id', 'h.id')
      .select(['h.id', 'h.world_id', 'c.city_id'])
      .where('h.id', '=', accountHouseId(userId))
      .executeTakeFirst();
    if (!house) return refuse('HOUSE_NOT_FOUND', 'This account has no house.');
    const order = await trx
      .insertInto('game.shop_orders')
      .values({
        user_id: userId,
        offer_id: DONATION_OFFER_ID,
        price_cents: input.amountCents,
        grants: [],
        duration_days: null,
        provider: provider.name,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await trx
      .insertInto('game.city_ornaments')
      .values({
        order_id: order.id,
        world_id: house.world_id,
        city_id: house.city_id,
        ornament: input.ornament,
        signed_by: input.signed ? house.id : null,
      })
      .execute();
    const checkoutUrl = await provider.checkoutUrl({
      orderId: order.id,
      offerId: DONATION_OFFER_ID,
      amountCents: input.amountCents,
    });
    emit({
      type: 'ShopOrderOpened',
      payload: {
        orderId: order.id,
        userId,
        offerId: DONATION_OFFER_ID,
        priceCents: input.amountCents,
      },
    });
    return { ok: true, data: { orderId: order.id, checkoutUrl } };
  },
});
