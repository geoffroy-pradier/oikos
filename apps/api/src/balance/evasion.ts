import { MAX_ORDER_QUANTITY } from '@oikos/contracts';
import { sql } from 'kysely';
import { cash, recipeOf, referenceOf, type City, type House, type Role } from './city';
import { assignedDue, EVADE_EVERY, reserveOf } from './liturgy';
import { INPUT_BID, place, type Seller } from './strategy';

/*
 * Esquives des liturgies jouées par le banc (#1150, docs/specs/06-cites-politique-communaute.md 6.4 et 05-economie.md
 * 5.5). Les maisons qui se dérobent toujours (`EVADE_EVERY`) jouent chacune une des trois esquives que la spécification
 * décrit (`evasionOf`) : le séquestre d'un achat que personne ne sert (`hideFromLevy`, #1029),
 * les stocks, que ni le dû ni le prélèvement ne comptent, et le coffre de la banque qu'elles fondent, dont le
 * prélèvement reprend le capital au-dessus de la réserve exigée. Ce sont des choix de stratégie du banc, pas de
 * l'équilibrage du jeu.
 */
export type Evasion = 'escrow' | 'stock' | 'vault';

/** Vrai si aucun site du portefeuille du rôle ne consomme d'intrant : une maison qui ne fait que récolter. */
export const harvestsOnly = (role: Pick<Role, 'sites'>) =>
  role.sites.every((recipeId) => recipeOf(recipeId).inputs.length === 0);

/**
 * Esquive de la maison de rang `rank` parmi les `housesCount` maisons des cités (aucune pour un armateur). Une maison
 * qui ne fait que récolter esquive par les stocks : un prélèvement partiel vide sa trésorerie, et elle n'a aucun intrant
 * à racheter le lendemain, quand un atelier de la cité resterait un jour sans produire. Les autres esquivent tour à tour
 * par le séquestre et par le coffre, dans l'ordre de leur rang.
 */
export function evasionOf(
  rank: number,
  housesCount: number,
  role: Pick<Role, 'sites'>,
): Evasion | undefined {
  if (rank >= housesCount || rank % EVADE_EVERY !== 0) return undefined;
  if (harvestsOnly(role)) return 'stock';
  return (rank / EVADE_EVERY) % 2 === 0 ? 'escrow' : 'vault';
}

/**
 * Biens qu'une maison qui esquive par les stocks n'achète pas : ce qu'elle vend elle-même, ce que les sites de son rôle
 * produisent et ce que son intendant vend pour elle. Sur un marché où l'offre dépasse la demande, le carnet sert à prix
 * égal l'ordre le plus ancien : en rachetant l'arriéré d'un concurrent, elle mettrait le sien devant ses ordres, et lui ne
 * vendrait plus rien (au banc, un pêcheur d'Elaia a ainsi pris toute la demande en poisson d'un saunier, dont le site
 * s'est arrêté faute d'entretien).
 */
export const ownGoods = (house: { role: Pick<Role, 'sites'>; delegated?: ReadonlySet<string> }) =>
  new Set([
    ...house.role.sites.flatMap((recipeId) =>
      recipeOf(recipeId).outputs.map((stack) => stack.goodId),
    ),
    ...(house.delegated ?? []),
  ]);

/** Offre de vente du carnet d'une cité : prix et quantité restante, et prix de référence du bien (le même pour un bien). */
export interface Ask {
  goodId: string;
  price: number;
  quantity: number;
  reference: number;
}

/** Fourchette des prix des échanges du jour d'un bien dans une cité. */
export interface DayRange {
  low: number;
  high: number;
}

/**
 * Achats d'une esquive par les stocks : les offres au prix des échanges du jour de sa cité (`traded`, entre le plus bas
 * et le plus haut) et sous le prix de référence, les moins chères au regard de ce prix d'abord (à égalité, par bien puis
 * par prix), tant que `budget` les paie, au plus `MAX_ORDER_QUANTITY` unités par bien. Ses achats ne déplacent donc pas
 * le prix que le banc observe : au-dessus du prix du jour, ils le feraient monter (au banc, le sel de Halos) ; un bien
 * qui ne s'est pas échangé ce jour-là, ou dont une offre reste sous ce prix, est en surabondance, et ses achats
 * seraient les seuls échanges à vil prix (au banc, le charbon de trois cités, dont la marge est tombée sous la moitié
 * de la médiane). À la référence ou au-dessus, la marchandise vaudrait moins que ce qu'elle coûte. Par bien, le prix le
 * plus haut retenu et la quantité : un ordre d'achat à ce prix est servi, offre par offre, exactement par ce qui est
 * retenu, car les offres d'un bien sont prises dans l'ordre de leur prix ; et ce que cela coûte. Rend aussi ce que
 * coûtent tous ces achats.
 */
export function stockPurchases(
  asks: readonly Ask[],
  budget: number,
  traded: ReadonlyMap<string, DayRange>,
) {
  const glut = new Set(
    asks
      .filter((ask) => ask.quantity > 0 && ask.price < (traded.get(ask.goodId)?.low ?? Infinity))
      .map((ask) => ask.goodId),
  );
  const sorted = [...asks]
    .filter(
      (ask) =>
        !glut.has(ask.goodId) &&
        ask.price > 0 &&
        ask.price <= (traded.get(ask.goodId)?.high ?? 0) &&
        ask.price < ask.reference &&
        ask.quantity > 0,
    )
    .sort(
      (a, b) =>
        a.price / a.reference - b.price / b.reference ||
        (a.goodId < b.goodId ? -1 : a.goodId > b.goodId ? 1 : 0) ||
        a.price - b.price,
    );
  const orders = new Map<string, { price: number; quantity: number; cost: number }>();
  let left = Math.max(0, Math.floor(budget));
  for (const ask of sorted) {
    const order = orders.get(ask.goodId) ?? { price: 0, quantity: 0, cost: 0 };
    const quantity = Math.min(
      ask.quantity,
      Math.floor(left / ask.price),
      MAX_ORDER_QUANTITY - order.quantity,
    );
    if (quantity <= 0) continue;
    orders.set(ask.goodId, {
      price: ask.price,
      quantity: order.quantity + quantity,
      cost: order.cost + quantity * ask.price,
    });
    left -= quantity * ask.price;
  }
  return { orders, cost: Math.max(0, Math.floor(budget)) - left };
}

/**
 * Intrants d'une journée de production des sites de la maison, au prix d'achat le plus haut de sa matinée (`INPUT_BID`
 * fois la référence) : ce que l'esquive par les stocks lui laisse, pour que ses ateliers tournent le lendemain.
 */
export const inputsDayCost = (house: House) =>
  house.sites.reduce((sum, site) => {
    const recipe = recipeOf(site.recipeId);
    const cycles = Math.floor(1440 / recipe.durationMinutes);
    return (
      sum +
      recipe.inputs.reduce(
        (cost, stack) =>
          cost +
          stack.quantity * cycles * Math.max(1, Math.round(referenceOf(stack.goodId) * INPUT_BID)),
        0,
      )
    );
  }, 0);

/**
 * Esquive par les stocks, jouée le soir de la veille de l'échéance, après les ticks du jour : la maison dépense sa
 * trésorerie au-delà de sa réserve et d'une journée d'intrants (`inputsDayCost`) en marchandise que les autres maisons
 * de sa cité ont encore en vente au prix du jour et sous la référence (`stockPurchases`), hors de ce qu'elle vend (`ownGoods`). La
 * clôture qui suit prélève ce qui reste. Ses matinées remettent la marchandise en vente, jamais sous la référence
 * (`Seller.resaleFloor`) : elle ne la brade pas, même à court de trésorerie après un prélèvement partiel (au banc, le
 * coût du panier d'Elaia a baissé), ni ne passe devant les maisons qui la lui ont vendue tant que leur prix reste sous
 * la référence (au banc, le charbon de quatre cités, dont la marge est tombée de moitié). La garder hors vente
 * priverait les PNJ de ce que le lendemain demande quand le marché se tend (au banc, le pain des hippeis d'Elaia).
 * Rend les oboles dépensées.
 */
export async function stockFromLevy(city: City, house: Seller, nextClose: Date, afterSeq: number) {
  if ((await assignedDue(city, house, nextClose)) === 0) return 0;
  const before = await cash(city, house.houseId);
  const budget = before - reserveOf(city, house) - inputsDayCost(house);
  if (budget <= 0) return 0;
  const rows = await city.db
    .selectFrom('game.orders')
    .select(['good_id', 'price', 'remaining'])
    .where('city_id', '=', city.cityId)
    .where('side', '=', 'sell')
    .where('status', '=', 'open')
    .where('house_id', '!=', house.houseId)
    .execute();
  // Échanges du jour dans sa cité : ceux d'après le dernier échange de la veille (`afterSeq`).
  const ranges = await city.db
    .selectFrom('game.trades as t')
    .innerJoin('game.orders as o', 'o.id', 't.sell_order_id')
    .select([
      'o.good_id',
      sql<string>`min(t.price)::text`.as('low'),
      sql<string>`max(t.price)::text`.as('high'),
    ])
    .where('o.city_id', '=', city.cityId)
    .where('t.seq', '>', String(afterSeq))
    .groupBy('o.good_id')
    .execute();
  const own = ownGoods(house);
  const { orders } = stockPurchases(
    rows
      .filter((row) => !own.has(row.good_id))
      .map((row) => ({
        goodId: row.good_id,
        price: Number(row.price),
        quantity: Number(row.remaining),
        reference: referenceOf(row.good_id),
      })),
    budget,
    new Map(ranges.map((row) => [row.good_id, { low: Number(row.low), high: Number(row.high) }])),
  );
  const floor = new Map(house.resaleFloor);
  for (const [goodId, { price, quantity }] of [...orders].sort(([a], [b]) => (a < b ? -1 : 1))) {
    await place(city, house, goodId, 'buy', price, quantity);
    floor.set(goodId, referenceOf(goodId));
  }
  house.resaleFloor = floor;
  return before - (await cash(city, house.houseId));
}
