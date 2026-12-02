import type { CityOrnament, DomainEvent } from '@oikos/contracts';
import type { Db } from '@oikos/db';
import { sql } from 'kysely';

/**
 * Rembourse une commande payée (#754), dans la transaction où l'avis du fournisseur l'applique, la commande verrouillée
 * par l'appelant : la commande passe à `refunded`, datée par la base ; chacune de ses périodes de droit est retirée et
 * finit maintenant, ou se réduit à rien si elle n'avait pas commencé, même celles de ses renouvellements ; le cosmétique
 * choisi d'un droit retiré est vidé, sauf si une autre commande en donne encore le droit ; l'ornement posé d'un don est
 * retiré de la cité. Les verrous des droits du compte sont pris d'abord, dans l'ordre des droits, comme le choix d'un
 * cosmétique les prend dans l'ordre des emplacements : aucun interblocage. Rien au grand livre ni au journal des stocks.
 */
export async function refundOrder(
  trx: Db,
  order: { id: string; user_id: string; grants: string[] },
): Promise<DomainEvent[]> {
  const revoked = [...new Set(order.grants)].sort();
  for (const entitlement of revoked)
    await sql`select pg_advisory_xact_lock(hashtextextended(${`entitlement:${order.user_id}:${entitlement}`}, 752))`.execute(
      trx,
    );
  await trx
    .updateTable('game.shop_orders')
    .set({ status: 'refunded' })
    .where('id', '=', order.id)
    .execute();
  await trx
    .updateTable('game.entitlements')
    .set({ revoked_at: sql<Date>`now()` })
    .where('order_id', '=', order.id)
    .where('revoked_at', 'is', null)
    .execute();
  if (revoked.length > 0) {
    // Un emplacement se vide si plus aucune période du même droit ne court après ce retrait.
    const lost = (
      slot: 'blazon' | 'frame',
    ) => sql<boolean>`${sql.ref(slot)} = any(${revoked}::text[])
      and not exists (select 1 from game.entitlements e where e.user_id = ${order.user_id}
        and e.entitlement = ${sql.ref(slot)} and e.starts_at <= now() and (e.ends_at is null or e.ends_at > now()))`;
    await trx
      .updateTable('game.house_cosmetics')
      .set({
        blazon: sql<string | null>`case when ${lost('blazon')} then null else blazon end`,
        frame: sql<string | null>`case when ${lost('frame')} then null else frame end`,
      })
      .where('house_id', 'in', (eb) =>
        eb.selectFrom('game.houses').select('id').where('user_id', '=', order.user_id),
      )
      .where(sql<boolean>`(blazon = any(${revoked}::text[]) or frame = any(${revoked}::text[]))`)
      .execute();
  }
  const events: DomainEvent[] = [
    { type: 'ShopOrderRefunded', payload: { orderId: order.id, userId: order.user_id, revoked } },
  ];
  const removed = await trx
    .updateTable('game.city_ornaments')
    .set({ removed_at: sql<Date>`now()` })
    .where('order_id', '=', order.id)
    .where('placed_at', 'is not', null)
    .where('removed_at', 'is', null)
    .returning(['city_id', 'ornament'])
    .executeTakeFirst();
  if (removed)
    events.push({
      type: 'CityOrnamentRemoved',
      payload: {
        orderId: order.id,
        cityId: removed.city_id,
        ornament: removed.ornament as CityOrnament,
      },
    });
  return events;
}
