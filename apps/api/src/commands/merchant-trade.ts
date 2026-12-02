import {
  MERCHANT_TRADE_ERROR_CODES,
  merchantTradeInputSchema,
  merchantTradeOutputSchema,
} from '@oikos/contracts';
import { accountHouseId, lockAgora } from '@oikos/operations';
import { notSanctioned, type Db } from '@oikos/db';
import { merchantTrade as tradeAt, type MerchantTrade as MerchantTradeLines } from '@oikos/sim';
import { sql } from 'kysely';
import { defineCommand, type CommandResult } from '../registry';

const refuse = (code: string, message: string): CommandResult<never> => ({
  ok: false,
  error: { code, message },
});
const NO_FUNDS = { code: 'INSUFFICIENT_FUNDS', message: 'Not enough money.' };
const NO_STOCK = { code: 'INSUFFICIENT_STOCK', message: 'Not enough free stock in this city.' };
const EXHAUSTED = { code: 'OFFER_EXHAUSTED', message: 'The merchant has not that much left.' };
const TOO_LARGE = { code: 'AMOUNT_TOO_LARGE', message: 'The amount is not a safe integer.' };

/**
 * Marché au prix affiché avec un marchand PNJ en escale (docs/specs/08-ia.md, 8.1 ; 05-economie.md, 5.5 ; #744). Le
 * marchand qui achète paie la maison depuis son robinet (`faucet_merchant_purchases`) et emporte le bien de son stock
 * libre dans la cité de l'escale vers `merchant_export` ; celui qui vend reçoit le prix dans son puits
 * (`sink_merchant_sales`) et le bien entre à ce stock depuis `merchant_import`. Une écriture `merchant.trade`, un
 * mouvement de stock, dans la transaction de la commande. Refusé hors escale, au-delà du reste de l'offre ou à un prix
 * autre que celui vu ; la base refait ces contrôles sous concurrence (migration 20261201000110).
 */
export const merchantTrade = defineCommand({
  name: 'merchant.trade',
  input: merchantTradeInputSchema,
  output: merchantTradeOutputSchema,
  errors: MERCHANT_TRADE_ERROR_CODES,
  // La base fait foi : ni découvert, ni stock réservé vendu. Le reste de l'offre est lu sous le verrou de l'offre, que
  // sa garde reprend : elle ne refuse rien que la commande n'ait déjà refusé.
  errorByConstraint: {
    accounts_no_overdraft: NO_FUNDS,
    inventories_reserved_within_quantity: NO_STOCK,
    inventories_quantity_check: NO_STOCK,
  },
  async handler({ trx, userId, emit, now, configAt }, input) {
    const house = await trx
      .selectFrom('game.houses')
      .select(['id', 'world_id'])
      .where('id', '=', accountHouseId(userId))
      .executeTakeFirst();
    if (!house) return refuse('HOUSE_NOT_FOUND', 'This account has no house.');
    // Ordre des verrous : l'agora du monde, puis l'offre, puis la trésorerie, puis le stock, comme un ordre ou une
    // offrande. La clôture prend l'agora avant toute trésorerie et tout stock : elle et le marché se suivent.
    await lockAgora(trx, house.world_id);
    // Sanction relue sous ce verrou, comme un ordre de l'agora (#528) : une exclusion validée pendant l'attente compte.
    const sanctioned = await trx
      .selectFrom('game.houses as h')
      .select('h.id')
      .where('h.id', '=', house.id)
      .where((eb) => eb.not(notSanctioned(sql.ref('h.user_id'))))
      .executeTakeFirst();
    if (sanctioned) return refuse('SUSPENDED', 'This account is suspended.');
    // La configuration en vigueur à l'instant de la transaction, pas au chargement de la commande (#1151).
    const config = await configAt(now);
    const offer = await trx
      .selectFrom('game.merchant_offers as o')
      .innerJoin('game.merchant_visits as v', 'v.id', 'o.visit_id')
      .select(['o.id', 'o.visit_id', 'o.good_id', 'o.side', 'o.quantity', 'o.price_oboles'])
      .select(['v.city_id', sql<boolean>`v.starts_at <= now() and now() < v.ends_at`.as('in_port')])
      .where('o.id', '=', input.offerId)
      .where('o.world_id', '=', house.world_id)
      .executeTakeFirst();
    // Un bien que la configuration en vigueur ne connaît plus n'entre ni ne sort (5.1) : l'offre n'existe plus.
    if (!offer || !config.goods.some((good) => good.id === offer.good_id))
      return refuse('OFFER_NOT_FOUND', 'Unknown offer.');
    if (!offer.in_port) return refuse('MERCHANT_NOT_IN_PORT', 'This merchant is not in port.');
    const price = Number(offer.price_oboles);
    if (price !== input.expectedPriceOboles)
      return refuse('PRICE_CHANGED', `The posted price is ${price} oboles.`);
    const remaining = await lockMerchantOffer(trx, offer);
    const result = tradeAt(offer.side, price, input.quantity, remaining);
    if (!result.ok) {
      const { code, message } = result.error === 'OVERFLOW' ? TOO_LARGE : EXHAUSTED;
      return refuse(code, message);
    }
    const written = await writeMerchantTrade(trx, house, offer, result.trade, price, remaining);
    if (!written) return refuse(NO_STOCK.code, NO_STOCK.message);
    emit({ type: 'MerchantTrade', payload: { ...written.event, houseId: house.id } });
    return { ok: true, data: written.data };
  },
});

/** Le reste d'une offre, lu sous le verrou de l'offre, que la garde de la base reprend ; tenu jusqu'à la fin. */
export async function lockMerchantOffer(trx: Db, offer: { id: string; quantity: string }) {
  await sql`select pg_advisory_xact_lock(hashtextextended(${`merchant_offer:${offer.id}`}, 0))`.execute(
    trx,
  );
  const { rows } = await sql<{ served: string }>`select coalesce(sum(quantity), 0) as served
    from game.stock_ledger where merchant_offer_id = ${offer.id}`.execute(trx);
  return Number(offer.quantity) - Number(rows[0]?.served ?? 0);
}

/** L'offre d'un marché, lue avec son escale. */
interface TradedOffer {
  id: string;
  visit_id: string;
  good_id: string;
  side: 'buy' | 'sell';
  city_id: string;
}

/**
 * Écrit un marché avec un marchand PNJ, sous le verrou de l'offre que l'appelant tient, au prix `price` : verrouille la
 * trésorerie puis le stock de la maison dans la cité de l'escale (créé pour un achat), puis une écriture
 * `merchant.trade` de deux lignes et un mouvement de stock rattaché à l'offre. Partagé par `merchant.trade` (prix
 * affiché) et `merchant.counterOffer` (prix convenu, #745) ; `null` sans stock à vendre dans cette cité.
 */
export async function writeMerchantTrade(
  trx: Db,
  house: { id: string; world_id: string },
  offer: TradedOffer,
  { oboles, lines, stock }: MerchantTradeLines,
  price: number,
  remaining: number,
) {
  const treasury = await trx
    .selectFrom('game.accounts')
    .select('id')
    .where('house_id', '=', house.id)
    .where('kind', '=', 'house')
    .forUpdate()
    .executeTakeFirstOrThrow();
  const market = { house_id: house.id, city_id: offer.city_id, good_id: offer.good_id };
  if (offer.side === 'sell')
    await trx
      .insertInto('game.inventories')
      .values({ world_id: house.world_id, ...market })
      .onConflict((conflict) => conflict.constraint('inventories_unique').doNothing())
      .execute();
  const inventory = await trx
    .selectFrom('game.inventories')
    .select('id')
    .where('house_id', '=', house.id)
    .where('city_id', '=', offer.city_id)
    .where('good_id', '=', offer.good_id)
    .forUpdate()
    .executeTakeFirst();
  if (!inventory) return null;

  const merchant = await trx
    .selectFrom('game.accounts')
    .select('id')
    .where('world_id', '=', house.world_id)
    .where('system_key', '=', lines[1].account)
    .executeTakeFirstOrThrow();
  const { quantity } = stock;
  const meta = { houseId: house.id, offerId: offer.id, side: offer.side, quantity, price };
  const entry = await trx
    .insertInto('game.ledger_entries')
    .values({ world_id: house.world_id, kind: 'merchant.trade', meta: JSON.stringify(meta) })
    .returning('id')
    .executeTakeFirstOrThrow();
  await trx
    .insertInto('game.ledger_lines')
    .values([
      { entry_id: entry.id, account_id: treasury.id, amount: lines[0].amount },
      { entry_id: entry.id, account_id: merchant.id, amount: lines[1].amount },
    ])
    .execute();
  await trx
    .insertInto('game.stock_ledger')
    .values({
      world_id: house.world_id,
      good_id: offer.good_id,
      quantity,
      ...(stock.from === 'house'
        ? { from_inventory_id: inventory.id, to_system: stock.to }
        : { from_system: stock.from, to_inventory_id: inventory.id }),
      kind: 'merchant.trade',
      ledger_entry_id: entry.id,
      merchant_offer_id: offer.id,
    })
    .execute();

  const event = {
    offerId: offer.id,
    visitId: offer.visit_id,
    cityId: offer.city_id,
    goodId: offer.good_id,
    side: offer.side,
    quantity,
    priceOboles: price,
    oboles,
  };
  return { entryId: entry.id, event, data: { ...event, remaining: remaining - quantity } };
}
