import { randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import { KALLISTE, owner } from './property.integration-fixtures';
import { WORLD } from './voyage.integration-fixtures';

/** Une escale d'un marchand sous un nom tiré au hasard, de `from` à `to` (en heures depuis maintenant) ; rend ses offres : huile, étain. */
export async function visit(
  from = -1,
  to = 24,
  model = `m${randomUUID().replace(/-/g, '').slice(0, 20)}`,
) {
  return owner.transaction().execute(async (trx) => {
    await sql`set local session_replication_role = replica`.execute(trx);
    const { rows } = await sql<{ id: string }>`insert into game.merchant_visits (world_id, model,
        city_id, planned_day, start_day, end_day, starts_at, ends_at, seed)
      values (${WORLD}, ${model}, ${KALLISTE}, 0, 1, 2,
        now() + make_interval(hours => ${from}), now() + make_interval(hours => ${to}), repeat('ab', 32))
      returning id`.execute(trx);
    const offers = await sql<{ id: string }>`insert into game.merchant_offers (world_id, visit_id,
        good_id, side, quantity, price_oboles)
      values (${WORLD}, ${rows[0]?.id}, 'olive_oil', 'buy', 50, 100),
        (${WORLD}, ${rows[0]?.id}, 'tin', 'sell', 50, 120) returning id`.execute(trx);
    return offers.rows.map((row) => row.id) as [string, string];
  });
}
