import { z } from 'zod';

const oboles = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const quantity = z.number().int().positive().max(1_000_000);
/** Sens d'une offre, vu du marchand : il achète aux maisons (`buy`) ou leur vend (`sell`). */
const side = z.enum(['buy', 'sell']);

/**
 * Commande `merchant.trade` (docs/specs/08-ia.md, 8.1 ; 05-economie.md, 5.5 ; #744) : la maison prend une offre d'un
 * marchand PNJ en escale, au prix affiché. Elle lui vend depuis son stock libre dans la cité de l'escale, ou lui achète
 * vers ce stock, en une écriture et un mouvement de stock.
 */
export const merchantTradeInputSchema = z.strictObject({
  offerId: z.uuid(),
  quantity,
  /** Prix affiché que le joueur a vu, par unité : un autre est refusé (`PRICE_CHANGED`), rien n'est échangé. */
  expectedPriceOboles: oboles,
});
export type MerchantTradeInput = z.infer<typeof merchantTradeInputSchema>;

const trade = {
  offerId: z.uuid(),
  visitId: z.uuid(),
  cityId: z.uuid(),
  goodId: z.string(),
  side,
  quantity,
  priceOboles: oboles,
  /** Montant du marché : prix affiché × quantité, reçu par la maison si le marchand achète, payé sinon. */
  oboles,
};
export const merchantTradeOutputSchema = z.object({
  ...trade,
  /** Ce qui reste de l'offre après le marché. */
  remaining: z.number().int().nonnegative(),
});
export type MerchantTradeOutput = z.infer<typeof merchantTradeOutputSchema>;

export const MERCHANT_TRADE_ERROR_CODES = [
  'HOUSE_NOT_FOUND',
  /** Offre inconnue, d'un autre monde, ou d'un bien que la configuration en vigueur ne connaît plus. */
  'OFFER_NOT_FOUND',
  /** L'escale n'a pas commencé ou est finie. */
  'MERCHANT_NOT_IN_PORT',
  /** Le prix affiché n'est pas celui que le client a envoyé : rien n'est échangé. */
  'PRICE_CHANGED',
  /** La quantité dépasse ce qui reste de l'offre. */
  'OFFER_EXHAUSTED',
  'INSUFFICIENT_FUNDS',
  /** Le stock libre de la maison dans la cité de l'escale, hors réservations des ventes, ne couvre pas la quantité. */
  'INSUFFICIENT_STOCK',
] as const;
export type MerchantTradeErrorCode = (typeof MERCHANT_TRADE_ERROR_CODES)[number];

export const merchantTradeEventSchema = z.strictObject({
  type: z.literal('MerchantTrade'),
  payload: z.strictObject({ ...trade, houseId: z.uuid() }),
});
