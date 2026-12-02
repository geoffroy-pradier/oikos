import {
  MERCHANT_COUNTER_OFFER_ERROR_CODES,
  merchantCounterOfferInputSchema,
  merchantCounterOfferOutputSchema,
} from '@oikos/contracts';
import { notSanctioned } from '@oikos/db';
import { accountHouseId, lockAgora } from '@oikos/operations';
import {
  merchantCounter,
  merchantPriceLimit,
  merchantTerms,
  merchantTrade as tradeAt,
} from '@oikos/sim';
import { sql } from 'kysely';
import { defineCommand, type CommandResult } from '../registry';
import { lockMerchantOffer, writeMerchantTrade } from './merchant-trade';

const refuse = (code: string, message: string): CommandResult<never> => ({
  ok: false,
  error: { code, message },
});
const NO_FUNDS = { code: 'INSUFFICIENT_FUNDS', message: 'Not enough money.' };
const NO_STOCK = { code: 'INSUFFICIENT_STOCK', message: 'Not enough free stock in this city.' };
const CLOSED = {
  code: 'NEGOTIATION_CLOSED',
  message: 'The merchant will not haggle any more today.',
};

/**
 * Contre-offre à un marchand PNJ en escale (docs/specs/08-ia.md, 8.1 et 8.2 ; 05-economie.md, 5.5 ; #745). La maison
 * propose un prix pour une quantité d'une offre ; le marchand le compare à sa réserve, calculée hors modèle par
 * `merchantTerms` depuis son prix affiché, la Timè de la maison, ce qu'il en retient et les bornes de la configuration
 * en vigueur. Acceptée, elle conclut le marché à ce prix comme `merchant.trade`, dans la même transaction ; refusée, il
 * rend son prix suivant ; au-delà des tours du jour, `NEGOTIATION_CLOSED`. Fonds et stock sont vérifiés avant la
 * réponse, au prix proposé : un refus pour l'un d'eux ne dit rien de la réserve. La mémoire du marchand est mise à jour
 * dans la transaction : un marché conclu, et les négociations de la maison avec lui finies sur un refus quand leur
 * escale est finie. La base refait ces contrôles (migrations 20261201000800 et 0805).
 */
export const merchantCounterOffer = defineCommand({
  name: 'merchant.counterOffer',
  input: merchantCounterOfferInputSchema,
  output: merchantCounterOfferOutputSchema,
  errors: MERCHANT_COUNTER_OFFER_ERROR_CODES,
  errorByConstraint: {
    accounts_no_overdraft: NO_FUNDS,
    inventories_reserved_within_quantity: NO_STOCK,
    inventories_quantity_check: NO_STOCK,
  },
  async handler({ trx, userId, emit, now, configAt }, input) {
    const house = await trx
      .selectFrom('game.houses')
      .select(['id', 'world_id', 'user_id'])
      .where('id', '=', accountHouseId(userId))
      .executeTakeFirst();
    if (!house) return refuse('HOUSE_NOT_FOUND', 'This account has no house.');
    // Ordre des verrous de `merchant.trade` : l'agora du monde, l'offre, la trésorerie, le stock.
    await lockAgora(trx, house.world_id);
    // Sanction relue sous ce verrou, comme un ordre de l'agora (#528).
    const sanctioned = await trx
      .selectFrom('game.houses as h')
      .select('h.id')
      .where('h.id', '=', house.id)
      .where((eb) => eb.not(notSanctioned(sql.ref('h.user_id'))))
      .executeTakeFirst();
    if (sanctioned) return refuse('SUSPENDED', 'This account is suspended.');
    // La configuration en vigueur à l'instant de la transaction : ses bornes limitent la réserve (#1151).
    const config = await configAt(now);
    const offer = await trx
      .selectFrom('game.merchant_offers as o')
      .innerJoin('game.merchant_visits as v', 'v.id', 'o.visit_id')
      .select(['o.id', 'o.visit_id', 'o.good_id', 'o.side', 'o.quantity', 'o.price_oboles'])
      .select(['v.city_id', 'v.model'])
      .select(sql<boolean>`v.starts_at <= now() and now() < v.ends_at`.as('in_port'))
      .where('o.id', '=', input.offerId)
      .where('o.world_id', '=', house.world_id)
      .executeTakeFirst();
    const good = config.goods.find((known) => known.id === offer?.good_id);
    if (!offer || !good) return refuse('OFFER_NOT_FOUND', 'Unknown offer.');
    if (!offer.in_port) return refuse('MERCHANT_NOT_IN_PORT', 'This merchant is not in port.');
    const rules = config.merchants?.negotiation;
    if (!rules) return refuse(CLOSED.code, CLOSED.message);
    const remaining = await lockMerchantOffer(trx, offer);
    const { rows } = await sql<{ day: number; rounds: string }>`
      select d.day, (select count(*) from game.merchant_counter_offers c
        where c.house_id = ${house.id} and c.offer_id = ${offer.id} and c.game_day = d.day) as rounds
      from (select game.game_day_at(now()) as day) d`.execute(trx);
    const day = rows[0]?.day;
    if (day === undefined || day === null)
      throw new Error('No game day: no configuration in force');
    const round = Number(rows[0]?.rounds ?? 0) + 1;
    if (round > rules.roundsPerDay) return refuse(CLOSED.code, CLOSED.message);
    const { quantity, priceOboles } = input;
    const lines = tradeAt(offer.side, priceOboles, quantity, remaining);
    // Un montant non sûr (`OVERFLOW`) est déjà refusé par le schéma d'entrée : seul le reste de l'offre refuse ici.
    if (!lines.ok) return refuse('OFFER_EXHAUSTED', 'The merchant has not that much left.');

    // Fonds ou stock libre au prix proposé, avant toute réponse du marchand.
    const treasury = await trx
      .selectFrom('game.accounts')
      .select('balance')
      .where('house_id', '=', house.id)
      .where('kind', '=', 'house')
      .forUpdate()
      .executeTakeFirstOrThrow();
    if (offer.side === 'sell' && Number(treasury.balance) < lines.trade.oboles)
      return refuse(NO_FUNDS.code, NO_FUNDS.message);
    if (offer.side === 'buy') {
      const stock = await trx
        .selectFrom('game.inventories')
        .select(['quantity', 'reserved'])
        .where('house_id', '=', house.id)
        .where('city_id', '=', offer.city_id)
        .where('good_id', '=', offer.good_id)
        .forUpdate()
        .executeTakeFirst();
      if (!stock || Number(stock.quantity) - Number(stock.reserved) < quantity)
        return refuse(NO_STOCK.code, NO_STOCK.message);
    }

    // Mémoire : une offre d'une escale finie de ce marchand où la maison a essuyé un refus après son dernier marché
    // conclu (ou sans en conclure) est un abandon ; un marché symbolique au premier tour n'efface pas les refus suivants.
    await sql`insert into game.merchant_memories (world_id, house_id, model, offer_id, fact, game_day)
      select distinct c.world_id, c.house_id, v.model, c.offer_id, 'abandoned', ${day}::integer
      from game.merchant_counter_offers c
      join game.merchant_offers o on o.id = c.offer_id
      join game.merchant_visits v on v.id = o.visit_id
      where c.house_id = ${house.id} and v.model = ${offer.model} and v.ends_at <= now()
        and c.outcome = 'refused'
        and not exists (select 1 from game.merchant_counter_offers a
                        where a.house_id = c.house_id and a.offer_id = c.offer_id and a.outcome = 'accepted'
                          and (a.game_day, a.round) > (c.game_day, c.round))
      on conflict (house_id, offer_id, fact) do nothing`.execute(trx);
    const memory = await trx
      .selectFrom('game.merchant_memories')
      .select(sql<string>`count(*)`.as('abandons'))
      .where('house_id', '=', house.id)
      .where('model', '=', offer.model)
      .where('fact', '=', 'abandoned')
      .executeTakeFirstOrThrow();
    const honor = await trx
      .selectFrom('game.honor')
      .select('honor')
      .where('house_id', '=', house.id)
      .executeTakeFirst();
    const rule = config.merchants?.models[offer.model]?.offers.find(
      (known) => known.goodId === offer.good_id && known.side === offer.side,
    );
    const terms = merchantTerms({
      side: offer.side,
      postedPriceOboles: Number(offer.price_oboles),
      limitPriceOboles: merchantPriceLimit(rule, good.referencePriceOboles, offer.side),
      honor: Number(honor?.honor ?? 0),
      abandons: Number(memory.abandons),
      rules,
    });
    const answer = merchantCounter(terms, round, priceOboles);
    const nextPriceOboles = answer.outcome === 'refused' ? answer.nextPriceOboles : null;
    const told = {
      offerId: offer.id,
      visitId: offer.visit_id,
      round,
      quantity,
      priceOboles,
      outcome: answer.outcome,
      nextPriceOboles,
    };
    const written =
      answer.outcome === 'accepted'
        ? await writeMerchantTrade(trx, house, offer, lines.trade, priceOboles, remaining)
        : null;
    if (answer.outcome === 'accepted' && !written) return refuse(NO_STOCK.code, NO_STOCK.message);
    await trx
      .insertInto('game.merchant_counter_offers')
      .values({
        world_id: house.world_id,
        house_id: house.id,
        offer_id: offer.id,
        game_day: day,
        round,
        quantity,
        price_oboles: priceOboles,
        reserve_oboles: terms.reserveOboles,
        outcome: answer.outcome,
        reply_oboles: nextPriceOboles,
        ledger_entry_id: written?.entryId ?? null,
      })
      .execute();
    if (written) {
      await trx
        .insertInto('game.merchant_memories')
        .values({
          world_id: house.world_id,
          house_id: house.id,
          model: offer.model,
          offer_id: offer.id,
          fact: 'deal',
          game_day: day,
        })
        .onConflict((conflict) => conflict.constraint('merchant_memories_once').doNothing())
        .execute();
      emit({ type: 'MerchantTrade', payload: { ...written.event, houseId: house.id } });
    }
    emit({ type: 'MerchantCounterOffer', payload: { ...told, houseId: house.id } });
    return {
      ok: true,
      data: { ...told, roundsLeft: rules.roundsPerDay - round, trade: written?.data ?? null },
    };
  },
});
