import { eventDaySeed } from '@oikos/engine';
import { dailyCloseAt, planMerchantVisits } from '@oikos/sim';
import { sql } from 'kysely';
import { cash, config, free, recipeOf, referenceOf, type City } from './city';
import { reserveOf } from './liturgy';
import { assertAdmitted, INPUT_BID, MERCHANT_SOLD_SHARE, type Seller } from './strategy';

/*
 * Marchands PNJ en escale joués par le banc (#765, docs/specs/08-ia.md 8.1, 05-economie.md 5.5). Comme pour les
 * événements du monde (`events.ts`), la clôture d'un jour passé ne planifie rien : le banc planifie lui-même, après
 * chaque clôture, ce qu'elle aurait planifié, avec le tirage du jeu (`planMerchantVisits`, graine du jour par
 * `eventDaySeed`), gardes coupées le temps de l'écriture. Une maison traite au prix affiché par `merchant.trade`, que la
 * base juge à son heure réelle : l'escale y est ramenée le temps de la commande (`inPort`), comme l'échéance d'une
 * liturgie (`liturgy.ts`). Stratégie, choix du banc : une maison vend à un marchand qui achète la moitié de son stock
 * libre d'un bien, au plus le reste de l'offre, si le prix affiché atteint son prix demandé du jour ; elle achète à un
 * marchand qui vend un intrant de ses ateliers, au plus une journée de production, au prix d'achat de ses intrants.
 * Un armateur achète au marchand de son port ce qu'il y livre, au plus au prix qu'il paie à sa source.
 */

/** Ce que les maisons du banc ont échangé avec les marchands : robinet `faucet_merchant_purchases`, puits `sink_merchant_sales`. */
export interface Merchants {
  visits: number;
  sold: number;
  soldOboles: number;
  bought: number;
  boughtOboles: number;
}
export const newMerchants = (): Merchants => ({
  visits: 0,
  sold: 0,
  soldOboles: 0,
  bought: 0,
  boughtOboles: 0,
});

/** Escales que la clôture du jour `day` planifie, écrites sur ses tirages : celles qui commencent `planningLeadDays` plus tard. */
export async function planMerchants(world: City, cities: readonly City[], day: number) {
  const rules = world.played.merchants;
  if (!rules) return 0;
  const gameDay = world.firstDay + day;
  const startDay = gameDay + rules.planningLeadDays;
  const { seed } = await world.db
    .selectFrom('game.worlds')
    .select('seed')
    .where('id', '=', world.worldId)
    .executeTakeFirstOrThrow();
  const idOf = new Map(cities.map((city) => [city.slug, city.cityId]));
  const daySeed = eventDaySeed(seed, startDay);
  const visits = planMerchantVisits({
    daySeed,
    startDay,
    models: rules.models,
    cities: [...idOf.keys()],
    referencePrice: (goodId) => referenceOf(goodId),
  });
  if (visits.length === 0) return 0;
  await guardsOff(world, ['merchant_visits_guard', 'merchant_offers_guard'], async (conn) => {
    for (const visit of visits) {
      const { id } = await conn
        .insertInto('game.merchant_visits')
        .values({
          world_id: world.worldId,
          model: visit.model,
          city_id: idOf.get(visit.cityId) ?? '',
          planned_day: gameDay,
          start_day: visit.startDay,
          end_day: visit.endDay,
          starts_at: dailyCloseAt(visit.startDay, config.clock),
          ends_at: dailyCloseAt(visit.endDay, config.clock),
          seed: daySeed,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      await conn
        .insertInto('game.merchant_offers')
        .values(
          visit.offers.map((offer) => ({
            world_id: world.worldId,
            visit_id: id,
            good_id: offer.goodId,
            side: offer.side,
            quantity: offer.quantity,
            price_oboles: offer.priceOboles,
          })),
        )
        .execute();
    }
  });
  return visits.length;
}

/**
 * Gardes des escales coupées le temps de `body`, hors transaction : la clé de la clôture planifiée, différée, est vérifiée
 * à la validation de chaque insertion, et la table ne se modifie pas avec un contrôle différé en attente (`events.ts`).
 * Deux parties jouées en même temps sur une base (simulateur) se sérialisent par un verrou consultatif.
 */
async function guardsOff(
  world: City,
  guards: readonly string[],
  body: (conn: City['owner']) => Promise<void>,
) {
  const table = (guard: string) =>
    sql.raw(guard.startsWith('merchant_offers') ? 'game.merchant_offers' : 'game.merchant_visits');
  await world.owner.connection().execute(async (conn) => {
    await sql`select pg_advisory_lock(hashtext('balance.merchant_guards'))`.execute(conn);
    try {
      for (const guard of guards)
        await sql`alter table ${table(guard)} disable trigger ${sql.raw(guard)}`.execute(conn);
      try {
        await body(conn);
      } finally {
        for (const guard of guards)
          await sql`alter table ${table(guard)} enable trigger ${sql.raw(guard)}`.execute(conn);
      }
    } finally {
      await sql`select pg_advisory_unlock(hashtext('balance.merchant_guards'))`.execute(conn);
    }
  });
}

/** L'escale ramenée de `shift` millisecondes, garde d'immuabilité coupée (`shift` négatif : rendue à l'heure de jeu). */
const shiftVisit = (city: City, visitId: string, shift: number) =>
  guardsOff(city, ['merchant_visits_immutable'], async (conn) => {
    await sql`update game.merchant_visits set starts_at = starts_at + ${shift}::float8 * interval '1 millisecond',
      ends_at = ends_at + ${shift}::float8 * interval '1 millisecond' where id = ${visitId}`.execute(
      conn,
    );
  });

/** `merchant.trade` joué à l'heure réelle de la base, l'escale ramenée autour d'elle le temps de la commande. */
async function inPort(city: City, house: Seller, offer: Offer, quantity: number, now: Date) {
  const shift = Date.now() - now.getTime();
  await shiftVisit(city, offer.visit_id, shift);
  try {
    return await city.send(house.user, 'merchant.trade', {
      offerId: offer.id,
      quantity,
      expectedPriceOboles: Number(offer.price_oboles),
    });
  } finally {
    await shiftVisit(city, offer.visit_id, -shift);
  }
}

interface Offer {
  id: string;
  visit_id: string;
  good_id: string;
  side: 'buy' | 'sell';
  price_oboles: string;
  left: string;
}

/**
 * Marchés d'une maison avec les marchands en escale dans sa cité à l'heure de jeu `now`, sa récolte faite, son stock
 * libre. Un armateur (`resale` : les biens qu'il livre à sa cité, et le prix au plus qu'il les paie à sa source) ne vend
 * rien au marchand, et lui achète ce qu'il livre, au plus à ce prix, pour le revendre comme sa cargaison.
 */
export async function merchantMorning(
  city: City,
  house: Seller,
  now: Date,
  merchants: Merchants,
  resale?: ReadonlyMap<string, number>,
) {
  const { rows: offers } =
    await sql<Offer>`select o.id, o.visit_id, o.good_id, o.side, o.price_oboles,
      (o.quantity - coalesce((select sum(s.quantity) from game.stock_ledger s where s.merchant_offer_id = o.id), 0))::text as left
    from game.merchant_offers o join game.merchant_visits v on v.id = o.visit_id
    where v.city_id = ${city.cityId} and v.starts_at <= ${now} and ${now} < v.ends_at
    order by o.id`.execute(city.db);
  const inputs = new Map<string, number>();
  for (const site of house.sites) {
    const recipe = recipeOf(site.recipeId);
    for (const stack of recipe.inputs)
      inputs.set(
        stack.goodId,
        (inputs.get(stack.goodId) ?? 0) +
          stack.quantity * Math.floor(1440 / recipe.durationMinutes),
      );
  }
  for (const offer of offers) {
    const price = Number(offer.price_oboles);
    const reference = referenceOf(offer.good_id);
    const stock = await free(city, house.houseId, offer.good_id);
    const available = async () =>
      Math.floor(((await cash(city, house.houseId)) - reserveOf(city, house)) / price);
    const quantity = resale
      ? offer.side === 'sell' && price <= (resale.get(offer.good_id) ?? 0)
        ? await available()
        : 0
      : offer.side === 'buy'
        ? price >= (house.asks.get(offer.good_id) ?? reference) && !inputs.has(offer.good_id)
          ? Math.floor(stock / MERCHANT_SOLD_SHARE)
          : 0
        : price <= reference * INPUT_BID
          ? Math.min((inputs.get(offer.good_id) ?? 0) - stock, await available())
          : 0;
    const taken = Math.min(quantity, Number(offer.left));
    if (taken <= 0) continue;
    const traded = await inPort(city, house, offer, taken, now);
    assertAdmitted(traded, true, 'merchant.trade');
    if (!traded.ok) continue;
    if (offer.side === 'buy')
      [merchants.sold, merchants.soldOboles] = [
        merchants.sold + 1,
        merchants.soldOboles + taken * price,
      ];
    else
      [merchants.bought, merchants.boughtOboles] = [
        merchants.bought + 1,
        merchants.boughtOboles + taken * price,
      ];
  }
}
