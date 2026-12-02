import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { aiDailyQuota } from './patron';

describe('quota d’IA d’un compte Mécène (8.4, #752)', () => {
  it('multiplie le quota pour un Mécène, arrondi à l’unité inférieure', () => {
    expect(aiDailyQuota(10, true, 20_000)).toBe(20);
    expect(aiDailyQuota(3, true, 15_000)).toBe(4);
    expect(aiDailyQuota(1, true, 15_000)).toBe(1);
    expect(aiDailyQuota(1, true, 19_999)).toBe(1);
    expect(aiDailyQuota(1, true, 20_000)).toBe(2);
    expect(aiDailyQuota(1_000, true, 100_000)).toBe(10_000);
  });

  it('laisse le quota tel quel sans droit, sans réglage, ou à 10 000 points ; un quota nul reste nul', () => {
    expect(aiDailyQuota(10, false, 20_000)).toBe(10);
    expect(aiDailyQuota(10, true, undefined)).toBe(10);
    expect(aiDailyQuota(10, true, 10_000)).toBe(10);
    expect(aiDailyQuota(0, true, 100_000)).toBe(0);
  });

  it('refuse un quota ou un relèvement hors de leurs bornes, qui l’abaisserait', () => {
    for (const [quota, raise] of [
      [-1, 20_000],
      [1.5, 20_000],
      [10, 9_999],
      [10, 15_000.5],
      [Number.NaN, 20_000],
    ] as const)
      expect(() => aiDailyQuota(quota, true, raise)).toThrow(RangeError);
  });

  it('propriétés : jamais moins que le quota, jamais plus que le relèvement exact, croissant', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 1_000 }),
        fc.integer({ min: 10_000, max: 100_000 }),
        fc.integer({ min: 0, max: 10_000 }),
        fc.boolean(),
        (quota, raise, more, patron) => {
          const raised = aiDailyQuota(quota, patron, raise);
          expect(raised).toBeGreaterThanOrEqual(quota);
          expect(raised * 10_000).toBeLessThanOrEqual(quota * (patron ? raise : 10_000));
          expect(quota * (patron ? raise : 10_000) - raised * 10_000).toBeLessThan(10_000);
          expect(
            aiDailyQuota(quota, patron, Math.min(raise + more, 100_000)),
          ).toBeGreaterThanOrEqual(raised);
          expect(aiDailyQuota(quota + 1, patron, raise)).toBeGreaterThanOrEqual(raised);
        },
      ),
    );
  });
});
