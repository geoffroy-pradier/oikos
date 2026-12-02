import type { Db } from '@oikos/db';
import { sql } from 'kysely';

/**
 * Vrai si le compte a un droit Mécène en cours à l'heure de la base (9, #752) : une période commencée et pas encore
 * finie. Lu dans la transaction de la commande ; une période qui finit rend aussitôt les quotas ordinaires.
 */
export async function isPatron(trx: Db, userId: string): Promise<boolean> {
  const row = await trx
    .selectFrom('game.entitlements')
    .select(sql<number>`1`.as('one'))
    .where('user_id', '=', userId)
    .where('entitlement', '=', 'patron')
    .where('starts_at', '<=', sql<Date>`now()`)
    .where((eb) => eb.or([eb('ends_at', 'is', null), eb('ends_at', '>', sql<Date>`now()`)]))
    .executeTakeFirst();
  return row !== undefined;
}
