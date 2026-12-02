import { useClockRules, useRows } from './data';
import { useGameTime } from './game-time';
import { buyerOf, parseOrders, parsePeriods, type Buyer, type Order, type Period } from './shop';

/** Lecture d'une vue : en cours, lue, ou en échec (jamais prise pour « rien »). */
export type ReadState = 'loading' | 'ready' | 'failed';

/**
 * Le compte peut-il acheter (9) : sa naissance déclarée (`public.my_birth`) jugée comme le fait `shop.checkout`, au
 * jour de jeu, dans le fuseau de l'horloge du monde. `buyer` est nul tant que la lecture n'est pas faite, ou si elle
 * est illisible ou sans fuseau de jeu : l'état est alors `loading` ou `failed`, et l'écran n'offre aucun achat.
 */
export function useBuyer(): {
  buyer: Buyer | null;
  state: ReadState;
  reload: () => Promise<unknown>;
} {
  const birth = useRows<unknown>('my_birth', 'birth_year, birth_month', 'birth_year');
  const clock = useClockRules();
  const now = useGameTime();
  // Sans fuseau de jeu connu, la majorité ne se juge pas : lecture en échec, jamais un compte jugé majeur.
  const timezone = clock.rules?.clock?.timezone ?? null;
  const buyer =
    birth.rows === null || timezone === null ? null : buyerOf(birth.rows, timezone, now);
  const pending = birth.rows === null || (clock.rules === null && !clock.failed);
  const state: ReadState =
    birth.failed || clock.failed
      ? 'failed'
      : pending
        ? 'loading'
        : buyer === null
          ? 'failed'
          : 'ready';
  return {
    buyer,
    state,
    reload: () => Promise.all([birth.reload(), clock.reload()]),
  };
}

/** Périodes de droit du compte (`public.my_entitlements`), les plus récentes en dernier. */
export function useEntitlements(): {
  periods: Period[] | null;
  state: ReadState;
  reload: () => Promise<unknown>;
} {
  const read = useRows<unknown>(
    'my_entitlements',
    'entitlement, starts_at, ends_at, order_id',
    'starts_at',
  );
  const periods = read.rows === null ? null : parsePeriods(read.rows);
  const state: ReadState = read.failed
    ? 'failed'
    : read.rows === null
      ? 'loading'
      : periods === null
        ? 'failed'
        : 'ready';
  return { periods, state, reload: read.reload };
}

/** Commandes du compte (`public.my_shop_orders`), pour savoir ce qui se résilie. */
export function useOrders(): { orders: Order[] | null; reload: () => Promise<unknown> } {
  const read = useRows<unknown>(
    'my_shop_orders',
    'id, status, cancelled_at, refunded_at',
    'created_at',
  );
  return { orders: read.rows === null ? null : parseOrders(read.rows), reload: read.reload };
}
