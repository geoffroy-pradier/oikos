import { campsOf, type Conflict, type ConflictSide } from './conflicts';

/** Clé d'une route, la même dans les deux sens. */
export const routeKey = (a: string, b: string) => [a, b].sort().join('|');

/** Port sous embargo : les maisons des cités `targets` y paient le droit de port majoré de `rateBps` (6.5, 5.6). */
export interface EmbargoedPort {
  cityId: string;
  rateBps: number;
  targets: readonly string[];
}

/**
 * Ce que les conflits en cours font à la carte (6.5) : les routes fermées par un blocus, entre une cité de chaque camp,
 * et les ports du camp qui déclare un embargo. Un conflit fini n'a plus d'effet ; le trajet allongé d'une guerre de
 * course ne ferme rien et n'est pas dessiné.
 */
export function mapEffects(conflicts: readonly Conflict[], sides: readonly ConflictSide[]) {
  const camps = campsOf(sides);
  const closed = new Set<string>();
  const embargoed: EmbargoedPort[] = [];
  for (const conflict of conflicts) {
    const camp = camps.get(conflict.id);
    if (conflict.endedAt !== null || !camp) continue;
    if (conflict.kind === 'blockade')
      for (const from of camp.declarer)
        for (const to of camp.target) closed.add(routeKey(from, to));
    if (conflict.kind === 'embargo')
      for (const cityId of camp.declarer)
        embargoed.push({ cityId, rateBps: conflict.effectBps, targets: camp.target });
  }
  return { closed, embargoed };
}
