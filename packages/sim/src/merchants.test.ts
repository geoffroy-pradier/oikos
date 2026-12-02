import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  merchantPostedPrice,
  merchantPriceBounds,
  merchantPriceCrossings,
  merchantTrade,
  planMerchantVisits,
  type MerchantModelRules,
  type MerchantPlanningInput,
  type MerchantSide,
} from './merchants';
import { merchantPriceLimit } from './merchant-negotiation';
import { planWorldEvents } from './world-events';

const PRICES: Record<string, number> = { olive_oil: 30, tin: 40, wheat: 1 };
const referencePrice = (goodId: string) => PRICES[goodId];
const offer = (goodId: string, side: MerchantSide, q: [number, number], bps: [number, number]) => ({
  goodId,
  side,
  minQuantity: q[0],
  maxQuantity: q[1],
  minPriceBps: bps[0],
  maxPriceBps: bps[1],
});
const OIL = offer('olive_oil', 'buy', [40, 160], [9000, 11500]);
const TIN = offer('tin', 'sell', [20, 80], [10000, 13000]);
const phoenician: MerchantModelRules = {
  probabilityBps: 10_000,
  minDays: 2,
  maxDays: 4,
  offers: [OIL, TIN],
};
const input = (over: Partial<MerchantPlanningInput> = {}): MerchantPlanningInput => ({
  daySeed: 'a'.repeat(64),
  startDay: 20_000,
  models: { phoenician },
  cities: ['kalliste', 'elaia'],
  referencePrice,
  ...over,
});
const seeds = fc.string({ minLength: 1, maxLength: 64 });

describe('merchantPostedPrice', () => {
  it('arrondi contre la monnaie en circulation : à l’obole inférieure à l’achat, supérieure à la vente', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 1_000_000 }),
        fc.integer({ min: 1, max: 100_000 }),
        (reference, bps) => {
          const exact = reference * bps; // en dix-millièmes d'obole, exact sous 2^53
          const buy = merchantPostedPrice(reference, bps, 'buy');
          const sell = merchantPostedPrice(reference, bps, 'sell');
          expect(buy * 10_000 <= exact && exact < (buy + 1) * 10_000).toBe(true);
          expect(sell * 10_000 >= exact && exact > (sell - 1) * 10_000).toBe(true);
          expect(sell - buy).toBe(exact % 10_000 === 0 ? 0 : 1);
          expect(sell).toBeGreaterThanOrEqual(1);
        },
      ),
    );
    // Cas limites : la référence exacte, une demi-obole, et un achat qui tombe sous une obole.
    expect(merchantPostedPrice(30, 10_000, 'buy')).toBe(30);
    expect(merchantPostedPrice(1, 5_000, 'buy')).toBe(0);
    expect(merchantPostedPrice(1, 5_000, 'sell')).toBe(1);
    expect(merchantPostedPrice(3, 15_000, 'buy')).toBe(4);
    expect(merchantPostedPrice(3, 15_000, 'sell')).toBe(5);
    expect(() => merchantPostedPrice(0, 10_000, 'buy')).toThrow(RangeError);
    expect(() => merchantPostedPrice(10, 0, 'sell')).toThrow(RangeError);
    expect(() => merchantPostedPrice(Number.MAX_SAFE_INTEGER, 100_000, 'sell')).toThrow(RangeError);
  });
});

describe('planMerchantVisits', () => {
  it('déterministe, et chaque tirage reste dans ses bornes', () => {
    fc.assert(
      fc.property(seeds, fc.integer({ min: 0, max: 100_000 }), (daySeed, startDay) => {
        const given = input({ daySeed, startDay });
        const visits = planMerchantVisits(given);
        expect(planMerchantVisits(given)).toEqual(visits);
        expect(visits).toHaveLength(1);
        for (const visit of visits) {
          expect(['elaia', 'kalliste']).toContain(visit.cityId);
          expect(visit.endDay - visit.startDay).toBeGreaterThanOrEqual(2);
          expect(visit.endDay - visit.startDay).toBeLessThanOrEqual(4);
          const [oil, tin] = visit.offers;
          expect(oil?.quantity).toBeGreaterThanOrEqual(40);
          expect(oil?.quantity).toBeLessThanOrEqual(160);
          expect(oil?.priceOboles).toBeGreaterThanOrEqual(27); // ⌊30 × 0,9⌋
          expect(oil?.priceOboles).toBeLessThanOrEqual(34); // ⌊30 × 1,15⌋
          expect(tin?.priceOboles).toBeGreaterThanOrEqual(40);
          expect(tin?.priceOboles).toBeLessThanOrEqual(52);
          expect([oil?.side, tin?.side]).toEqual(['buy', 'sell']);
        }
      }),
    );
  });

  it('probabilité nulle, sans cité ou sans offre possible : aucune escale', () => {
    expect(
      planMerchantVisits(input({ models: { phoenician: { ...phoenician, probabilityBps: 0 } } })),
    ).toEqual([]);
    expect(planMerchantVisits(input({ cities: [] }))).toEqual([]);
    expect(planMerchantVisits(input({ models: {} }))).toEqual([]);
    // Un bien inconnu est écarté ; un achat au prix nul aussi ; sans offre restante, pas d'escale.
    const cheap = offer('wheat', 'buy', [1, 9], [100, 9_999]);
    const unknown = { ...TIN, goodId: 'unobtainium' };
    expect(
      planMerchantVisits(
        input({ models: { phoenician: { ...phoenician, offers: [cheap, unknown] } } }),
      ),
    ).toEqual([]);
  });

  it('une offre écartée ne change pas les tirages des autres', () => {
    fc.assert(
      fc.property(seeds, (daySeed) => {
        const full = planMerchantVisits(input({ daySeed }));
        const unknown = { ...OIL, goodId: 'unobtainium' };
        const partial = planMerchantVisits(
          input({
            daySeed,
            models: { phoenician: { ...phoenician, offers: [unknown, TIN] } },
          }),
        );
        expect(partial).toEqual(full.map((visit) => ({ ...visit, offers: visit.offers.slice(1) })));
      }),
    );
  });

  it('chaque marchand a son générateur : ni les autres marchands ni les événements du monde n’y changent rien', () => {
    fc.assert(
      fc.property(seeds, fc.integer({ min: 1, max: 10_000 }), (daySeed, probabilityBps) => {
        const alone = planMerchantVisits(input({ daySeed }));
        const other = { ...phoenician, probabilityBps, minDays: 1, maxDays: 9 };
        const both = planMerchantVisits(
          input({ daySeed, models: { egyptian: other, phoenician } }),
        );
        expect(both.filter((visit) => visit.model === 'phoenician')).toEqual(alone);
        // Ordre des cités et des modèles indifférent.
        const shuffled = planMerchantVisits(
          input({
            daySeed,
            cities: ['elaia', 'kalliste', 'elaia'],
            models: { phoenician, egyptian: other },
          }),
        );
        expect(shuffled).toEqual(both);
      }),
    );
    // Un marchand nommé comme un événement du monde ne partage pas son générateur : à même probabilité, leurs
    // tirages d'occurrence, qui seraient identiques sur un même générateur, divergent pour certaines graines.
    const storm = {
      probabilityBps: 5_000,
      minDays: 1,
      maxDays: 9,
      minMagnitudeBps: 0,
      maxMagnitudeBps: 0,
    };
    const routes = [['a', 'b']] as const;
    const seedsWhereTheyDiffer = Array.from({ length: 200 }, (_, n) => `${n}`).filter((daySeed) => {
      const event = planWorldEvents({
        daySeed,
        startDay: 1,
        models: { storm },
        cities: [],
        routes,
      });
      const models = { storm: { ...phoenician, probabilityBps: 5_000 } };
      return event.length !== planMerchantVisits(input({ daySeed, models })).length;
    });
    expect(seedsWhereTheyDiffer.length).toBeGreaterThan(0);
  });
});

describe('merchantTrade', () => {
  const sides = fc.constantFrom<MerchantSide>('buy', 'sell');
  const positive = fc.integer({ min: 1, max: 1_000_000 });
  it('conservation : une écriture équilibrée, la monnaie et les unités ne passent que par le marchand', () => {
    fc.assert(
      fc.property(
        sides,
        positive,
        positive,
        fc.nat({ max: 1_000_000 }),
        (side, price, quantity, extra) => {
          const result = merchantTrade(side, price, quantity, quantity + extra);
          if (!result.ok) throw new Error(result.error);
          const { oboles, lines, stock } = result.trade;
          expect(oboles).toBe(price * quantity);
          expect(lines[0].amount + lines[1].amount).toBe(0);
          // La maison gagne ce que le robinet crée, ou perd ce que le puits détruit ; ses unités font l'inverse.
          const treasury = lines[0].amount;
          const houseUnits = (stock.to === 'house' ? 1 : -1) * stock.quantity;
          expect(Math.sign(treasury)).toBe(-Math.sign(houseUnits));
          expect([lines[1].account, stock.to === 'house' ? stock.from : stock.to]).toEqual(
            side === 'buy'
              ? ['faucet_merchant_purchases', 'merchant_export']
              : ['sink_merchant_sales', 'merchant_import'],
          );
          expect(Math.abs(treasury)).toBe(oboles);
          expect(stock.quantity).toBe(quantity);
        },
      ),
    );
  });

  it('au plus le reste de l’offre ; un reste nul ne sert rien ; un montant trop grand est refusé', () => {
    fc.assert(
      fc.property(sides, positive, positive, (side, price, quantity) => {
        expect(merchantTrade(side, price, quantity, quantity - 1)).toEqual({
          ok: false,
          error: 'EXCEEDS_REMAINING',
        });
        expect(merchantTrade(side, price, quantity, quantity).ok).toBe(true);
      }),
    );
    expect(merchantTrade('sell', 1, 1, 0)).toEqual({ ok: false, error: 'EXCEEDS_REMAINING' });
    const big = Number.MAX_SAFE_INTEGER;
    expect(merchantTrade('buy', big, 2, 2)).toEqual({ ok: false, error: 'OVERFLOW' });
    expect(merchantTrade('buy', big, 1, 1).ok).toBe(true);
    for (const [price, quantity, remaining] of [
      [0, 1, 1],
      [1, 0, 1],
      [1.5, 1, 1],
      [1, 1, -1],
    ] as const)
      expect(() => merchantTrade('buy', price, quantity, remaining)).toThrow(RangeError);
  });
});

describe('merchantPriceBounds et merchantPriceCrossings (#1151)', () => {
  const price = (goodId: string, side: MerchantSide, priceOboles: number) => ({
    goodId,
    side,
    priceOboles,
  });
  it('l’achat le plus cher et la vente la moins chère de chaque bien, sur tous les modèles, dans les deux ordres', () => {
    expect(merchantPriceBounds({ phoenician }, referencePrice)).toEqual([
      price('olive_oil', 'buy', 34),
      price('tin', 'sell', 40),
    ]);
    const other: MerchantModelRules = {
      ...phoenician,
      offers: [
        offer('olive_oil', 'buy', [1, 1], [9000, 12_000]),
        offer('tin', 'sell', [1, 1], [9000, 9000]),
        offer('wheat', 'buy', [1, 1], [100, 9000]),
        offer('unobtainium', 'sell', [1, 1], [100, 100]),
      ],
    };
    const both = [price('olive_oil', 'buy', 36), price('tin', 'sell', 36)];
    expect(merchantPriceBounds({ phoenician, other }, referencePrice)).toEqual(both);
    expect(merchantPriceBounds({ other, phoenician }, referencePrice)).toEqual(both);
    expect(merchantPriceBounds({ phoenician, none: undefined }, () => undefined)).toEqual([]);
  });

  it('un achat au-dessus d’une vente de l’autre côté croise, dans les deux sens ; à prix égal, rien', () => {
    const open = [price('olive_oil', 'sell', 30), price('tin', 'buy', 50), price('wine', 'buy', 9)];
    expect(merchantPriceCrossings([price('olive_oil', 'buy', 34)], open)).toEqual(['olive_oil']);
    expect(merchantPriceCrossings(open, [price('olive_oil', 'buy', 34)])).toEqual(['olive_oil']);
    expect(merchantPriceCrossings([price('olive_oil', 'buy', 30)], open)).toEqual([]);
    expect(merchantPriceCrossings([price('tin', 'sell', 49)], open)).toEqual(['tin']);
    expect(
      merchantPriceCrossings([price('tin', 'sell', 50), price('tin', 'buy', 99)], open),
    ).toEqual([]);
    const all = [price('wine', 'sell', 1), price('tin', 'sell', 1), price('olive_oil', 'buy', 99)];
    expect(merchantPriceCrossings(all, open)).toEqual(['olive_oil', 'tin', 'wine']);
  });

  // Modèles dont, pour chaque bien, chaque écart d'achat reste sous chaque écart de vente (le contrôle de la
  // configuration, `merchantsIssues`), et des prix de référence tirés au hasard. Écarts serrés autour de la référence
  // et petites références : des prix voisins, souvent égaux ou à une obole, où l'arrondi décide.
  const goods = ['olive_oil', 'tin', 'wheat'];
  const [LOW, HIGH] = [8_000, 12_000];
  const consistent = fc
    .record({
      cuts: fc.tuple(...goods.map(() => fc.integer({ min: LOW + 1, max: HIGH }))),
      references: fc.tuple(...goods.map(() => fc.integer({ min: 1, max: 60 }))),
      models: fc.array(
        fc.array(
          fc.record({
            good: fc.integer({ min: 0, max: goods.length - 1 }),
            side: fc.constantFrom<MerchantSide>('buy', 'sell'),
            gaps: fc.tuple(fc.nat(HIGH), fc.nat(HIGH)),
          }),
          { minLength: 1, maxLength: 4 },
        ),
        { minLength: 1, maxLength: 3 },
      ),
    })
    .map(({ cuts, references, models }) => {
      const reference = (goodId: string) => references[goods.indexOf(goodId)];
      const rules = models.map((offers) => ({
        probabilityBps: 10_000,
        minDays: 1,
        maxDays: 1,
        offers: offers.map(({ good, side, gaps }) => {
          const cut = cuts[good] ?? HIGH;
          // Achat dans [LOW, cut - 1], vente dans [cut, HIGH].
          const [low, high] = side === 'buy' ? [LOW, cut - 1] : [cut, HIGH];
          const [a, b] = gaps.map((gap) => low + (gap % (high - low + 1))) as [number, number];
          return offer(goods[good] ?? '', side, [1, 1], [Math.min(a, b), Math.max(a, b)]);
        }),
      }));
      return { reference, models: Object.fromEntries(rules.map((r, i) => [`m${i}`, r])) };
    });

  it('propriété : sous des écarts qui ne se croisent pas, les prix ne se croisent pas non plus, arrondis compris', () => {
    fc.assert(
      fc.property(consistent, ({ models, reference }) => {
        const bounds = merchantPriceBounds(models, reference);
        expect(merchantPriceCrossings(bounds, bounds)).toEqual([]);
      }),
    );
  });

  it('propriété de conservation : sans croisement, aucun aller-retour entre deux escales ne fait sortir de monnaie', () => {
    fc.assert(
      fc.property(consistent, consistent, seeds, seeds, (before, after, seedA, seedB) => {
        // Escales planifiées sous l'ancienne version, encore ouvertes, et sous la nouvelle.
        const plan = (version: typeof before, daySeed: string) =>
          planMerchantVisits({
            daySeed,
            startDay: 1,
            models: version.models,
            cities: ['kalliste'],
            referencePrice: version.reference,
          }).flatMap((visit) => visit.offers);
        const open = plan(before, seedA);
        const crossed = merchantPriceCrossings(
          merchantPriceBounds(after.models, after.reference),
          open,
        );
        // Prix que la nouvelle version permet : ses offres planifiées, et la limite de contre-offre de chaque règle.
        const limits = Object.values(after.models).flatMap((model) =>
          model.offers.flatMap((rule) => {
            const limit = merchantPriceLimit(rule, after.reference(rule.goodId), rule.side);
            return limit === undefined ? [] : [{ ...rule, priceOboles: limit }];
          }),
        );
        const offers = [...open, ...plan(after, seedB), ...limits];
        const pumped = new Set<string>();
        for (const sold of offers)
          for (const bought of offers) {
            if (sold.side !== 'sell' || bought.side !== 'buy' || sold.goodId !== bought.goodId)
              continue;
            // La maison achète une unité à l'un et la revend à l'autre : ce qu'elle y gagne sort du robinet.
            const pay = merchantTrade('sell', sold.priceOboles, 1, 1);
            const earn = merchantTrade('buy', bought.priceOboles, 1, 1);
            if (!pay.ok || !earn.ok) throw new Error('one unit always trades');
            if (pay.trade.lines[0].amount + earn.trade.lines[0].amount > 0) pumped.add(sold.goodId);
          }
        // Un bien est signalé si et seulement si un aller-retour y crée de la monnaie.
        expect(crossed).toEqual([...pumped].sort());
      }),
    );
  });
});
