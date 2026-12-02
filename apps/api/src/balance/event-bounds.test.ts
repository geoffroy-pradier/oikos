import { describe, expect, it } from 'vitest';
import {
  CARAVAN_LIFT_CAP_SHARE,
  caravanLifts,
  caravanRange,
  npcVolumes,
  yieldGainBps,
} from './event-bounds';
import type { DayMeasure } from './measures';

/** Un jour mesuré où `slug` a échangé `volume` unités de `wine`, dont `bought` par des maisons. */
const day = (index: number, volume: number, bought = 0) =>
  ({
    day: index,
    traded: { elaia: { wine: { turnover: 0, volume } } },
    bought: { elaia: { wine: { turnover: 0, volume: bought } } },
  }) as unknown as DayMeasure;

describe('mesures du banc des événements (#1310)', () => {
  it('le volume des PNJ est celui des échanges, moins celui des ordres d’achat des maisons', () => {
    const days = [day(10, 20, 5), day(11, 18), { day: 12, traded: {}, bought: {} } as DayMeasure];
    expect(npcVolumes(days, 'elaia', 'wine')).toEqual([
      { day: 10, volume: 15 },
      { day: 11, volume: 18 },
      { day: 12, volume: 0 },
    ]);
  });

  it('une caravane compare ses jours mesurés aux autres jours du couple, hors de la mise en route', () => {
    const days = [day(10, 20), day(11, 20), day(12, 30), day(13, 28), day(14, 20)];
    const spans = [
      // Commence pendant la mise en route (les jours mesurés commencent au dixième) : quatre de ses jours sont mesurés.
      { slug: 'elaia', goodId: 'wine', startDay: 8, endDay: 14, magnitudeBps: 4000 },
      // Un autre bien, tout entier dans la mise en route : aucune ligne.
      { slug: 'elaia', goodId: 'oil', startDay: 3, endDay: 5, magnitudeBps: 4000 },
      // Après la fin du banc : elle ne compte pas, pas même dans l'ampleur la plus faible du couple.
      { slug: 'elaia', goodId: 'wine', startDay: 30, endDay: 32, magnitudeBps: 2000 },
    ];
    const [lift, ...others] = caravanLifts(days, spans);
    expect(others).toEqual([]);
    expect(lift).toMatchObject({ eventDays: 4, baseMean: 20, minBps: 4000, maxBps: 4000 });
    expect(lift?.eventMean).toBe(24.5);
  });

  it('la plage tenue par une caravane va de la moitié de sa plus faible ampleur à une fois et demie la plus forte', () => {
    const lift = {
      slug: 's',
      goodId: 'g',
      eventDays: 1,
      eventMean: 0,
      baseMean: 20,
      minBps: 2000,
      maxBps: 4000,
    };
    expect(caravanRange(lift).floor).toBeCloseTo(22);
    expect(caravanRange(lift).cap).toBeCloseTo(20 * (1 + 0.4 * CARAVAN_LIFT_CAP_SHARE));
  });

  it('le gain de rendement est l’écart à la récolte sans événement, nul sans récolte', () => {
    const tally = new Map([
      ['kalliste/good_year', { baseline: 10_944, actual: 11_256 }],
      ['elaia/drought', { baseline: 100, actual: 100 }],
      ['halos/good_year', { baseline: 0, actual: 0 }],
    ]);
    expect(yieldGainBps(tally, 'kalliste', 'good_year')).toBe(285);
    expect(yieldGainBps(tally, 'elaia', 'drought')).toBe(0);
    expect(yieldGainBps(tally, 'halos', 'good_year')).toBeNull();
    expect(yieldGainBps(tally, 'ampelos', 'good_year')).toBeNull();
  });
});
