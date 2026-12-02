import type { CityOrnament, DomainEvent } from '@oikos/contracts';
import type { Db } from '@oikos/db';
import { sql } from 'kysely';

/**
 * Pose l'ornement qu'un don réservait (#753), dans la transaction où l'avis du fournisseur paie le don, datée par la
 * base ; une commande qui n'est pas un don n'en a pas, et un ornement déjà posé ne l'est pas deux fois. L'événement ne
 * porte pas le montant.
 */
export async function placeOrnament(trx: Db, orderId: string): Promise<DomainEvent[]> {
  const placed = await trx
    .updateTable('game.city_ornaments')
    .set({ placed_at: sql<Date>`now()` })
    .where('order_id', '=', orderId)
    .where('placed_at', 'is', null)
    .returning(['city_id', 'ornament', 'signed_by'])
    .executeTakeFirst();
  if (!placed) return [];
  const payload = {
    orderId,
    cityId: placed.city_id,
    ornament: placed.ornament as CityOrnament,
    donorHouseId: placed.signed_by,
  };
  return [{ type: 'CityOrnamentPlaced', payload }];
}
