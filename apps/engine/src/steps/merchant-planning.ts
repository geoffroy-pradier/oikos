import { dailyCloseAt, planMerchantVisits } from '@oikos/sim';
import { sql } from 'kysely';
import type { CloseStep } from '../close';
import { eventDaySeed } from './world-event-planning';

/**
 * Planification des escales des marchands PNJ (8.1, 7.4 ; #744). La clôture qui ouvre le jour J planifie les escales
 * qui commencent au jour J + `merchants.planningLeadDays`, tirées par `planMerchantVisits` sur la graine des événements
 * de ce jour, parmi les cités du monde connues de la configuration, au prix de référence en vigueur. Une escale commence
 * à la clôture qui ouvre son premier jour et finit à celle qui ouvre le jour qui la suit ; ses offres sont écrites avec
 * elle. Comme les événements du monde : sans section ou sans marchand à probabilité non nulle, l'étape ne lit rien ; un
 * jour dont le début est déjà atteint n'est pas planifié ; une escale déjà planifiée pour ce marchand et ce jour ne
 * l'est pas une seconde fois ; aucun verrou que celui de la clôture du monde, que la garde de la base reprend. Elle ne
 * touche ni monnaie ni stock.
 */
export const merchantPlanning: CloseStep = {
  name: 'merchantPlanning',
  async run({ trx, worldId, gameDay, config }) {
    const rules = config.merchants;
    const none = (startDay: number | null) => ({ startDay, planned: 0, models: [] as string[] });
    if (!rules) return none(null);
    const startDay = gameDay + rules.planningLeadDays;
    if (!Object.values(rules.models).some((model) => (model?.probabilityBps ?? 0) > 0))
      return none(startDay);
    const startsAt = dailyCloseAt(startDay, config.clock);
    const { rows } = await sql<{
      reached: boolean;
    }>`select now() >= ${startsAt}::timestamptz as reached`.execute(trx);
    if (rows[0]?.reached !== false) return none(startDay);
    const world = await trx
      .selectFrom('game.worlds')
      .select('seed')
      .where('id', '=', worldId)
      .executeTakeFirstOrThrow();
    const cities = await trx
      .selectFrom('game.cities')
      .select(['id', 'slug'])
      .where('world_id', '=', worldId)
      .execute();
    const idOf = new Map(
      cities
        .filter((city) => config.cities.some((known) => known.id === city.slug))
        .map((city) => [city.slug, city.id]),
    );
    const prices = new Map(config.goods.map((good) => [good.id, good.referencePriceOboles]));
    const daySeed = eventDaySeed(world.seed, startDay);
    const visits = planMerchantVisits({
      daySeed,
      startDay,
      models: rules.models,
      cities: [...idOf.keys()],
      referencePrice: (goodId) => prices.get(goodId),
    });
    const planned: string[] = [];
    for (const visit of visits) {
      const cityId = idOf.get(visit.cityId);
      if (cityId === undefined)
        throw new Error(`Merchant visit drawn on unknown city ${visit.cityId}`);
      const row = await trx
        .insertInto('game.merchant_visits')
        .values({
          world_id: worldId,
          model: visit.model,
          city_id: cityId,
          planned_day: gameDay,
          start_day: visit.startDay,
          end_day: visit.endDay,
          starts_at: dailyCloseAt(visit.startDay, config.clock),
          ends_at: dailyCloseAt(visit.endDay, config.clock),
          seed: daySeed,
        })
        .onConflict((conflict) => conflict.constraint('merchant_visits_once').doNothing())
        .returning('id')
        .executeTakeFirst();
      if (!row) continue;
      await trx
        .insertInto('game.merchant_offers')
        .values(
          visit.offers.map((offer) => ({
            world_id: worldId,
            visit_id: row.id,
            good_id: offer.goodId,
            side: offer.side,
            quantity: offer.quantity,
            price_oboles: offer.priceOboles,
          })),
        )
        .execute();
      planned.push(visit.model);
    }
    return { startDay, planned: planned.length, models: planned };
  },
};
