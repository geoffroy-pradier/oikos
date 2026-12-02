import { describe, expect, it } from 'vitest';
import type { Conflict, ConflictSide } from './conflicts';
import { mapEffects, routeKey } from './map-conflicts';

const conflict = (id: string, kind: Conflict['kind'], over: Partial<Conflict> = {}): Conflict => ({
  id,
  kind,
  declaringCityId: 'a',
  declaringLeagueId: null,
  targetCityId: 'c',
  targetLeagueId: null,
  effectBps: kind === 'embargo' ? 2500 : 0,
  startDay: 1,
  endDay: 9,
  endedAt: null,
  outcome: null,
  ...over,
});
const sides = (id: string, declarer: string[], target: string[]): ConflictSide[] => [
  ...declarer.map((cityId) => ({ conflictId: id, cityId, side: 'declarer' as const })),
  ...target.map((cityId) => ({ conflictId: id, cityId, side: 'target' as const })),
];

describe('effets des conflits sur la carte (#743)', () => {
  it('un blocus ferme chaque route entre une cité de chaque camp, dans les deux sens', () => {
    const { closed, embargoed } = mapEffects(
      [conflict('k1', 'blockade')],
      sides('k1', ['a', 'b'], ['c', 'd']),
    );
    expect([...closed].sort()).toEqual(['a|c', 'a|d', 'b|c', 'b|d'].sort());
    expect(closed.has(routeKey('d', 'a'))).toBe(true);
    // Deux cités d'un même camp restent reliées.
    expect(closed.has(routeKey('a', 'b'))).toBe(false);
    expect(embargoed).toEqual([]);
  });

  it('un embargo met sous embargo les ports du camp qui déclare, pour les maisons du camp visé', () => {
    const { closed, embargoed } = mapEffects(
      [conflict('k1', 'embargo')],
      sides('k1', ['a', 'b'], ['c']),
    );
    expect(closed.size).toBe(0);
    expect(embargoed).toEqual([
      { cityId: 'a', rateBps: 2500, targets: ['c'] },
      { cityId: 'b', rateBps: 2500, targets: ['c'] },
    ]);
  });

  it('un conflit fini, une guerre de course ou un conflit sans camp ne change rien', () => {
    const { closed, embargoed } = mapEffects(
      [
        conflict('k1', 'blockade', { endedAt: 5, outcome: 'peace' }),
        conflict('k2', 'privateering', { effectBps: 5000 }),
        conflict('k3', 'embargo'),
      ],
      [...sides('k1', ['a'], ['c']), ...sides('k2', ['a'], ['c'])],
    );
    expect(closed.size).toBe(0);
    expect(embargoed).toEqual([]);
  });
});
