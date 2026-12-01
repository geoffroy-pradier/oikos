import { domainEventSchema, type DomainEvent } from '@oikos/contracts';
import type { Db } from '@oikos/db';
import { cancelLockedOrders } from '@oikos/operations';
import { ordersToRelease } from '@oikos/sim';

/** Ce qu'une maison a ramené à sa trésorerie pour un prélèvement d'office, en oboles. */
export interface Drawn {
  /** Séquestre des ordres d'achat annulés. */
  escrow: bigint;
}

const record = (trx: Db, events: readonly DomainEvent[]) =>
  events.length === 0
    ? Promise.resolve()
    : trx
        .insertInto('game.domain_events')
        .values(
          // Chaque événement passe par son schéma, comme `LiturgyLevied`.
          events.map((event) => {
            const { type, payload } = domainEventSchema.parse(event);
            return { command_id: null, type, payload: JSON.stringify(payload) };
          }),
        )
        .execute()
        .then(() => undefined);

/**
 * Réserves de la fortune liquide qu'un prélèvement d'office ramène à la trésorerie d'une maison dont la trésorerie ne
 * couvre pas le dû (6.4, #1029) : ce que la maison pourrait elle-même y ramener, dans l'ordre de l'assiette du dû
 * (`game.house_liquid_wealth`), jusqu'à couvrir le manque `shortfall`.
 * D'abord le séquestre : ses ordres d'achat ouverts, les plus récents d'abord (instant de pose, puis identifiant),
 * annulés en entier comme par `market.cancelOrder` (`ordersToRelease`, écriture `market.escrow_release`,
 * `OrderCancelled`).
 * Les stocks, les cargaisons et les biens n'y sont pas : ils ne comptent pas dans l'assiette.
 * Verrous, sous l'agora et après la trésorerie, que l'appelant tient : les ordres, dans l'ordre de `market.cancelOrder`.
 */
export async function drawLiquidReserves(
  trx: Db,
  context: { houseId: string; shortfall: bigint },
): Promise<Drawn> {
  const { houseId } = context;
  const drawn: Drawn = { escrow: 0n };
  if (context.shortfall <= 0n) return drawn;
  const events: DomainEvent[] = [];
  const orders = await trx
    .selectFrom('game.orders')
    .select(['id', 'world_id', 'house_id', 'city_id', 'good_id', 'side', 'price', 'remaining'])
    .where('house_id', '=', houseId)
    .where('side', '=', 'buy')
    .where('status', '=', 'open')
    .orderBy('created_at')
    .orderBy('id')
    .forUpdate()
    .execute();
  const released = ordersToRelease(
    context.shortfall,
    orders
      .map((order) => ({ ...order, escrow: BigInt(order.price) * BigInt(order.remaining) }))
      .reverse(),
  );
  await cancelLockedOrders(
    trx,
    released,
    (event) => events.push(event),
    () => ({ houseId, cause: 'liturgy.levy' }),
  );
  drawn.escrow = released.reduce((sum, order) => sum + order.escrow, 0n);
  await record(trx, events);
  return drawn;
}
