import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  merchantConcessionBps,
  merchantCounter,
  merchantPriceLimit,
  merchantTerms,
  type MerchantNegotiationRules,
  type MerchantTermsInput,
} from './merchant-negotiation';
import { merchantPostedPrice, merchantTrade, type MerchantSide } from './merchants';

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

describe('merchantCounter', () => {
  it('acceptée dans la réserve ; sinon un prix suivant entre le prix affiché et la réserve, qui avance avec les tours', () => {
    fc.assert(
      fc.property(inputs, prices, (input, price) => {
        const t = merchantTerms(input);
        const within = t.side === 'buy' ? price <= t.reserveOboles : price >= t.reserveOboles;
        let last = t.postedPriceOboles;
        for (let round = 1; round <= t.roundsPerDay; round += 1) {
          const reply = merchantCounter(t, round, price);
          if (within) {
            expect(reply).toEqual({ outcome: 'accepted' });
            continue;
          }
          if (reply.outcome !== 'refused') throw new Error('refusal expected');
          if (round === t.roundsPerDay) {
            expect(reply.nextPriceOboles).toBeNull();
            continue;
          }
          const next = reply.nextPriceOboles ?? Number.NaN;
          const [low, high] = [t.postedPriceOboles, t.reserveOboles].sort((a, b) => a - b) as [
            number,
            number,
          ];
          expect(next).toBeGreaterThanOrEqual(low);
          expect(next).toBeLessThanOrEqual(high);
          expect(t.side === 'buy' ? next >= last : next <= last).toBe(true);
          // Le prix suivant est accepté s'il est rendu tel quel.
          expect(merchantCounter(t, round + 1, next)).toEqual({ outcome: 'accepted' });
          last = next;
        }
      }),
    );
  });

  it('cas limites : la réserve exacte, une obole au-delà, le dernier tour, un tour hors bornes', () => {
    const buy = terms({ limitPriceOboles: 109 }); // 300 pb de 100 : réserve 103
    expect(merchantCounter(buy, 1, 103)).toEqual({ outcome: 'accepted' });
    expect(merchantCounter(buy, 1, 104)).toEqual({ outcome: 'refused', nextPriceOboles: 101 });
    expect(merchantCounter(buy, 2, 104)).toEqual({ outcome: 'refused', nextPriceOboles: 102 });
    expect(merchantCounter(buy, 3, 104)).toEqual({ outcome: 'refused', nextPriceOboles: null });
    expect(merchantCounter(buy, 1, 50)).toEqual({ outcome: 'accepted' });
    const sell = terms({ side: 'sell', limitPriceOboles: 1 }); // réserve 97
    expect(merchantCounter(sell, 1, 97)).toEqual({ outcome: 'accepted' });
    expect(merchantCounter(sell, 1, 96)).toEqual({ outcome: 'refused', nextPriceOboles: 99 });
    expect(merchantCounter(sell, 2, 96)).toEqual({ outcome: 'refused', nextPriceOboles: 98 });
    // Sans concession, le marchand répète son prix affiché.
    const firm = terms({ abandons: 3 });
    expect(merchantCounter(firm, 1, 101)).toEqual({ outcome: 'refused', nextPriceOboles: 100 });
    for (const round of [0, 4, 1.5])
      expect(() => merchantCounter(buy, round, 100)).toThrow(RangeError);
    expect(() => merchantCounter(buy, 1, 0)).toThrow(RangeError);
  });
});

describe('contre-offre et configuration (#1151)', () => {
  it('une contre-offre acceptée n’achète jamais plus cher ni ne vend moins cher que le prix affiché aux bornes', () => {
    // Pour toute référence, tout écart tiré entre les bornes d'une offre, toute Timè, tout souvenir et toute contre-offre
    // acceptée : le marchand qui achète ne paie pas plus que le prix affiché à l'écart le plus haut, celui qui vend ne
    // reçoit pas moins que le prix affiché à l'écart le plus bas. La comparaison des bornes entre marchands (#1151)
    // couvre donc aussi la contre-offre.
    fc.assert(
      fc.property(
        sides,
        fc.integer({ min: 1, max: 100_000 }),
        fc.integer({ min: 100, max: 100_000 }),
        fc.integer({ min: 100, max: 100_000 }),
        fc.integer({ min: 0, max: 10_000 }),
        rules,
        honors,
        abandons,
        prices,
        (side, reference, a, b, at, r, honor, gone, price) => {
          const rule = { minPriceBps: Math.min(a, b), maxPriceBps: Math.max(a, b) };
          const drawn =
            rule.minPriceBps + Math.floor(((rule.maxPriceBps - rule.minPriceBps) * at) / 10_000);
          const posted = merchantPostedPrice(reference, drawn, side);
          if (posted === 0) return;
          const limit = merchantPriceLimit(rule, reference, side);
          const t = merchantTerms({
            side,
            postedPriceOboles: posted,
            limitPriceOboles: limit,
            honor,
            abandons: gone,
            rules: r,
          });
          if (merchantCounter(t, 1, price).outcome !== 'accepted') return;
          if (side === 'buy')
            expect(price).toBeLessThanOrEqual(
              merchantPostedPrice(reference, rule.maxPriceBps, 'buy'),
            );
          else
            expect(price).toBeGreaterThanOrEqual(
              merchantPostedPrice(reference, rule.minPriceBps, 'sell'),
            );
          // Et le marché se conclut comme au prix affiché : conservation des deux lignes.
          const deal = merchantTrade(side, price, 1, 1);
          if (!deal.ok) throw new Error('trade expected');
          expect(deal.trade.lines[0].amount + deal.trade.lines[1].amount).toBe(0);
        },
      ),
    );
  });
});
