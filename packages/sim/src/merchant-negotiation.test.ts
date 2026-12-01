import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  merchantConcessionBps,
  merchantPriceLimit,
  merchantTerms,
  type MerchantNegotiationRules,
  type MerchantTermsInput,
} from './merchant-negotiation';
import type { MerchantSide } from './merchants';

const RULES: MerchantNegotiationRules = {
  roundsPerDay: 3,
  baseConcessionBps: 300,
  honorConcessionBpsPer1000: 100,
  abandonPenaltyBps: 100,
  maxConcessionBps: 1_000,
};
const sides = fc.constantFrom<MerchantSide>('buy', 'sell');
const rules = fc
  .record({
    roundsPerDay: fc.integer({ min: 1, max: 10 }),
    baseConcessionBps: fc.integer({ min: 0, max: 5_000 }),
    honorConcessionBpsPer1000: fc.integer({ min: 0, max: 5_000 }),
    abandonPenaltyBps: fc.integer({ min: 0, max: 5_000 }),
    maxConcessionBps: fc.integer({ min: 0, max: 5_000 }),
  })
  .filter((r) => r.baseConcessionBps <= r.maxConcessionBps);
const honors = fc.integer({ min: -1_000_000_000, max: 1_000_000_000 });
const abandons = fc.integer({ min: 0, max: 1_000 });
const prices = fc.integer({ min: 1, max: 1_000_000_000 });
const inputs = fc.record({
  side: sides,
  postedPriceOboles: prices,
  limitPriceOboles: fc.option(prices, { nil: undefined }),
  honor: honors,
  abandons,
  rules,
});
const terms = (over: Partial<MerchantTermsInput> = {}) =>
  merchantTerms({
    side: 'buy',
    postedPriceOboles: 100,
    limitPriceOboles: 1_000,
    honor: 0,
    abandons: 0,
    rules: RULES,
    ...over,
  });

describe('merchantConcessionBps', () => {
  it('bornée, croissante avec la Timè, décroissante avec les abandons', () => {
    fc.assert(
      fc.property(rules, honors, honors, abandons, abandons, (r, h1, h2, a1, a2) => {
        const c = merchantConcessionBps(r, h1, a1);
        expect(c).toBeGreaterThanOrEqual(0);
        expect(c).toBeLessThanOrEqual(r.maxConcessionBps);
        const [lo, hi] = h1 <= h2 ? [h1, h2] : [h2, h1];
        expect(merchantConcessionBps(r, lo, a1)).toBeLessThanOrEqual(
          merchantConcessionBps(r, hi, a1),
        );
        const [few, many] = a1 <= a2 ? [a1, a2] : [a2, a1];
        expect(merchantConcessionBps(r, h1, many)).toBeLessThanOrEqual(
          merchantConcessionBps(r, h1, few),
        );
      }),
    );
  });

  it('cas limites : départ, Timè négative arrondie vers le bas, plafond, plancher à zéro', () => {
    expect(merchantConcessionBps(RULES, 0, 0)).toBe(300);
    expect(merchantConcessionBps(RULES, 999, 0)).toBe(399);
    expect(merchantConcessionBps(RULES, -1, 0)).toBe(299);
    expect(merchantConcessionBps(RULES, -9, 0)).toBe(299);
    expect(merchantConcessionBps(RULES, -10, 0)).toBe(299);
    expect(merchantConcessionBps(RULES, -11, 0)).toBe(298);
    expect(merchantConcessionBps(RULES, 10_000, 0)).toBe(1_000);
    expect(merchantConcessionBps(RULES, 0, 3)).toBe(0);
    expect(merchantConcessionBps(RULES, 0, 2)).toBe(100);
    expect(merchantConcessionBps(RULES, -10_000, 0)).toBe(0);
    expect(() => merchantConcessionBps(RULES, 0.5, 0)).toThrow(RangeError);
    expect(() => merchantConcessionBps(RULES, 0, -1)).toThrow(RangeError);
  });
});

describe('merchantTerms', () => {
  it('la réserve ne franchit jamais le prix affiché dans le mauvais sens, ni la limite de la configuration', () => {
    fc.assert(
      fc.property(inputs, (input) => {
        const { reserveOboles: reserve, concessionBps } = merchantTerms(input);
        const posted = input.postedPriceOboles;
        const limit = input.limitPriceOboles ?? posted;
        expect(Number.isSafeInteger(reserve)).toBe(true);
        expect(concessionBps).toBe(merchantConcessionBps(input.rules, input.honor, input.abandons));
        if (input.side === 'buy') {
          expect(reserve).toBeGreaterThanOrEqual(posted);
          expect(reserve).toBeLessThanOrEqual(Math.max(posted, limit));
          // Arrondi contre la monnaie : pas plus que le prix affiché relevé de la concession exacte.
          expect(BigInt(reserve) * 10_000n).toBeLessThanOrEqual(
            BigInt(posted) * BigInt(10_000 + concessionBps),
          );
        } else {
          expect(reserve).toBeLessThanOrEqual(posted);
          expect(reserve).toBeGreaterThanOrEqual(Math.min(posted, limit));
          expect(BigInt(reserve) * 10_000n).toBeGreaterThanOrEqual(
            BigInt(posted) * BigInt(10_000 - concessionBps),
          );
          expect(reserve).toBeGreaterThanOrEqual(1);
        }
      }),
    );
  });

  it('plus de Timè, une réserve au moins aussi favorable ; plus d’abandons, au plus aussi favorable', () => {
    fc.assert(
      fc.property(inputs, honors, abandons, (input, honor, more) => {
        const better = (a: number, b: number) => (input.side === 'buy' ? a >= b : a <= b);
        const base = merchantTerms(input).reserveOboles;
        const higher = Math.max(input.honor, honor);
        expect(better(merchantTerms({ ...input, honor: higher }).reserveOboles, base)).toBe(true);
        const worse = merchantTerms({ ...input, abandons: input.abandons + more }).reserveOboles;
        expect(better(base, worse)).toBe(true);
      }),
    );
  });

  it('cas limites : arrondis, limite atteinte, limite passée de l’autre côté, offre que la configuration ne décrit plus', () => {
    // 3 % de 100 : 103 à l'achat, 97 à la vente ; 3 % de 7 (0,21 obole) : rien, arrondi contre la monnaie.
    expect(terms().reserveOboles).toBe(103);
    expect(terms({ side: 'sell', limitPriceOboles: 1 }).reserveOboles).toBe(97);
    expect(terms({ postedPriceOboles: 7 }).reserveOboles).toBe(7);
    expect(terms({ side: 'sell', postedPriceOboles: 7, limitPriceOboles: 1 }).reserveOboles).toBe(
      7,
    );
    expect(terms({ side: 'sell', postedPriceOboles: 34, limitPriceOboles: 1 }).reserveOboles).toBe(
      33,
    );
    expect(terms({ side: 'sell', postedPriceOboles: 1, limitPriceOboles: 1 }).reserveOboles).toBe(
      1,
    );
    // La limite de la configuration coupe la concession.
    expect(terms({ limitPriceOboles: 101 }).reserveOboles).toBe(101);
    expect(terms({ side: 'sell', limitPriceOboles: 99 }).reserveOboles).toBe(99);
    // Une limite passée de l'autre côté du prix affiché (référence changée depuis la planification) : rien de concédé.
    expect(terms({ limitPriceOboles: 90 }).reserveOboles).toBe(100);
    expect(terms({ side: 'sell', limitPriceOboles: 110 }).reserveOboles).toBe(100);
    expect(terms({ limitPriceOboles: undefined }).reserveOboles).toBe(100);
    expect(terms({ side: 'sell', limitPriceOboles: undefined }).reserveOboles).toBe(100);
    // Concession nulle : la réserve est le prix affiché.
    expect(terms({ abandons: 3 })).toMatchObject({ concessionBps: 0, reserveOboles: 100 });
    expect(() => terms({ postedPriceOboles: 0 })).toThrow(RangeError);
    expect(() => terms({ limitPriceOboles: 0 })).toThrow(RangeError);
  });
});

describe('merchantPriceLimit', () => {
  it('limite : sans règle ni référence, ou sous une obole, il n’y en a pas', () => {
    const rule = { minPriceBps: 9_000, maxPriceBps: 11_500 };
    expect(merchantPriceLimit(rule, 30, 'buy')).toBe(34);
    expect(merchantPriceLimit(rule, 30, 'sell')).toBe(27);
    expect(merchantPriceLimit(undefined, 30, 'buy')).toBeUndefined();
    expect(merchantPriceLimit(rule, undefined, 'sell')).toBeUndefined();
    expect(merchantPriceLimit({ minPriceBps: 100, maxPriceBps: 100 }, 1, 'buy')).toBeUndefined();
  });
});
