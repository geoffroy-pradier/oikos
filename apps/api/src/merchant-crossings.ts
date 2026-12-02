import type { GameConfig } from '@oikos/config';
import type { Db } from '@oikos/db';
import {
  gameDayAt,
  merchantPriceBounds,
  merchantPriceCrossings,
  type MerchantPrice,
  type MerchantSide,
} from '@oikos/sim';
import { sql } from 'kysely';

/** Prix extrêmes des marchands d'une version, à ses prix de référence : les limites d'une contre-offre (#745). */
const boundsOf = (config: GameConfig) => {
  const prices = new Map(config.goods.map((good) => [good.id, good.referencePriceOboles]));
  return merchantPriceBounds(config.merchants?.models ?? {}, (goodId) => prices.get(goodId));
};

/**
 * Biens dont une version programmée croiserait les prix des escales planifiées avant elle (05, 5.5 ; #1151) : les prix
 * affichés `open` des escales pas finies à son activation, et, si une clôture échue n'est pas encore enregistrée
 * (`closePending`), les prix extrêmes de la version en vigueur, sous laquelle elle planifiera encore. Pur.
 */
export function merchantCrossings(
  next: GameConfig,
  inForce: GameConfig,
  open: readonly MerchantPrice[],
  closePending: boolean,
): string[] {
  return merchantPriceCrossings(boundsOf(next), [
    ...open,
    ...(closePending ? boundsOf(inForce) : []),
  ]);
}

/**
 * Lit, tous mondes confondus, l'achat le plus cher et la vente la moins chère de chaque bien parmi les offres des escales
 * qui ne sont pas finies à `activateAt` (commencées ou non, épuisées comprises), et si un monde n'a pas encore enregistré
 * la clôture échue à `now` (en cours, ou à venir) ; rend `merchantCrossings`.
 */
export async function readMerchantCrossings(
  trx: Db,
  next: GameConfig,
  inForce: GameConfig,
  now: Date,
  activateAt: Date,
): Promise<string[]> {
  // Une seule instruction, donc un seul instantané (READ COMMITTED) : une clôture écrit ses escales et sa ligne de
  // `daily_closes` dans la même transaction. Lues en deux instructions, offres puis clôtures, une clôture validée entre
  // les deux échapperait aux deux : ses escales absentes de la première, elle-même enregistrée pour la seconde. Ici,
  // ou l'instantané la voit tout entière, ou il la tient pour en attente et compare à la version en vigueur.
  const { rows } = await sql<{
    pending: boolean;
    good_id: string | null;
    side: MerchantSide | null;
    price: string | null;
  }>`
    with pending as (
      select exists (select 1 from game.worlds w where not exists (
        select 1 from game.daily_closes c where c.world_id = w.id and c.game_day >= ${gameDayAt(now, inForce.clock)})
      ) as pending
    ), open as (
      select o.good_id, o.side,
        case o.side when 'buy' then max(o.price_oboles) else min(o.price_oboles) end as price
      from game.merchant_offers o join game.merchant_visits v on v.id = o.visit_id
      where v.ends_at > ${activateAt}
      group by o.good_id, o.side
    )
    select p.pending, o.good_id, o.side, o.price from pending p left join open o on true`.execute(
    trx,
  );
  const open = rows.flatMap(({ good_id: goodId, side, price }) =>
    goodId === null || side === null || price === null
      ? []
      : [{ goodId, side, priceOboles: Number(price) }],
  );
  return merchantCrossings(next, inForce, open, rows[0]?.pending !== false);
}
