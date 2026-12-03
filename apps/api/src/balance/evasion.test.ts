import { MAX_ORDER_QUANTITY } from '@oikos/contracts';
import { describe, expect, it } from 'vitest';
import { evasionOf, harvestsOnly, ownGoods, stockPurchases, type Ask } from './evasion';
import { recipeOf } from './city';
import { EVADE_EVERY } from './liturgy';

describe('esquives des liturgies du banc (#1150)', () => {
  const field = { sites: ['grow_wheat', 'catch_fish'] };
  const bakery = { sites: ['grow_wheat', 'mill_flour', 'bake_bread'] };

  it('une maison qui ne fait que récolter esquive par les stocks ; les autres, tour à tour par le séquestre et le coffre', () => {
    expect(harvestsOnly(field)).toBe(true);
    expect(harvestsOnly(bakery)).toBe(false);
    const ways = (role: { sites: string[] }) =>
      Array.from({ length: 6 * EVADE_EVERY }, (_, rank) => evasionOf(rank, 24, role));
    expect(ways(bakery).filter((way) => way !== undefined)).toEqual([
      'escrow',
      'vault',
      'escrow',
      'vault',
      'escrow',
      'vault',
    ]);
    expect(ways(field).filter((way) => way !== undefined)).toEqual(Array(6).fill('stock'));
    // Les autres maisons des cités ne se dérobent pas, ni les armateurs (au-delà des 24 maisons des cités).
    for (const role of [field, bakery]) {
      expect(
        ways(role).filter((way, rank) => way !== undefined && rank % EVADE_EVERY !== 0),
      ).toEqual([]);
      expect(evasionOf(24, 24, role)).toBeUndefined();
    }
  });

  it('les stocks : jamais un bien que la maison produit ni un bien que son intendant vend', () => {
    const outputs = (sites: string[]) =>
      sites.flatMap((recipeId) => recipeOf(recipeId).outputs.map((stack) => stack.goodId));
    expect([...ownGoods({ role: field })].sort()).toEqual(outputs(field.sites).sort());
    expect(ownGoods({ role: field })).toContain('fish');
    expect(ownGoods({ role: bakery })).toContain('bread');
    expect(ownGoods({ role: bakery })).not.toContain('fish');
    expect(ownGoods({ role: bakery, delegated: new Set(['wine']) })).toContain('wine');
  });

  const ask = (goodId: string, price: number, quantity: number, reference: number): Ask => ({
    goodId,
    price,
    quantity,
    reference,
  });

  // Prix des échanges du jour de la cité, par bien.
  const day = (entries: Record<string, [number, number]>) =>
    new Map(Object.entries(entries).map(([goodId, [low, high]]) => [goodId, { low, high }]));

  it('les stocks : au prix du jour et sous la référence, les moins chères au regard de la référence d’abord, tant que le budget les paie', () => {
    const asks = [
      ask('wine', 40, 10, 36), // au-dessus de la référence : jamais
      ask('bread', 15, 50, 15), // à la référence : jamais
      ask('bread', 14, 5, 15), // 0,93 fois la référence
      ask('bread', 12, 5, 15), // 0,8
      ask('fish', 10, 100, 12), // 0,83
    ];
    const traded = day({ wine: [40, 40], bread: [12, 15], fish: [10, 11] });
    // 60 pour le pain à 12, puis 140 pour 14 poissons à 10 : le budget est épuisé avant le pain à 14.
    const { orders, cost } = stockPurchases(asks, 200, traded);
    expect(Object.fromEntries(orders)).toEqual({
      bread: { price: 12, quantity: 5, cost: 60 },
      fish: { price: 10, quantity: 14, cost: 140 },
    });
    expect(cost).toBe(200);
    // Plus de budget : le pain à 14 après le poisson, servi au prix le plus haut retenu ; jamais le pain à 15 ni le vin.
    expect(Object.fromEntries(stockPurchases(asks, 10_000, traded).orders)).toEqual({
      bread: { price: 14, quantity: 10, cost: 60 + 70 },
      fish: { price: 10, quantity: 100, cost: 1_000 },
    });
  });

  it('les stocks : rien au-dessus du prix du jour, rien d’un bien qui ne s’est pas échangé ni d’un bien dont une offre reste sous ce prix', () => {
    const asks = [ask('bread', 12, 5, 15), ask('bread', 14, 5, 15), ask('fish', 10, 100, 12)];
    // Le pain s'est échangé à 12 seulement : celui à 14 ne s'achète pas ; le poisson ne s'est pas échangé.
    expect(
      Object.fromEntries(stockPurchases(asks, 10_000, day({ bread: [12, 12] })).orders),
    ).toEqual({
      bread: { price: 12, quantity: 5, cost: 60 },
    });
    // Le pain s'est échangé à 13 et 14 : l'offre à 12 reste sous ce prix, le pain est en surabondance.
    expect(
      Object.fromEntries(
        stockPurchases(asks, 10_000, day({ bread: [13, 14], fish: [10, 10] })).orders,
      ),
    ).toEqual({ fish: { price: 10, quantity: 100, cost: 1_000 } });
    expect(stockPurchases(asks, 10_000, new Map()).cost).toBe(0);
  });

  it('un budget nul, négatif ou qui ne paie aucune unité n’achète rien ; une offre vide ou gratuite est ignorée', () => {
    const asks = [ask('wine', 30, 10, 36), ask('salt', 0, 10, 7), ask('fish', 10, 0, 12)];
    const traded = day({ wine: [30, 30], salt: [1, 6], fish: [10, 10] });
    for (const budget of [0, -50, 29])
      expect(stockPurchases(asks, budget, traded)).toEqual({ orders: new Map(), cost: 0 });
    expect(Object.fromEntries(stockPurchases(asks, 80.9, traded).orders)).toEqual({
      wine: { price: 30, quantity: 2, cost: 60 },
    });
  });

  it('au plus la quantité d’un ordre par bien, et le coût ne dépasse jamais le budget', () => {
    const asks = [ask('wheat', 1, MAX_ORDER_QUANTITY, 6), ask('wheat', 2, 10, 6)];
    const { orders, cost } = stockPurchases(asks, 10 * MAX_ORDER_QUANTITY, day({ wheat: [1, 2] }));
    expect(orders.get('wheat')).toEqual({
      price: 1,
      quantity: MAX_ORDER_QUANTITY,
      cost: MAX_ORDER_QUANTITY,
    });
    expect(cost).toBe(MAX_ORDER_QUANTITY);
    // Le carnet sert chaque ordre offre par offre, les moins chères d'abord, au prix de chaque offre : il coûte ce que le
    // plan annonce, jamais plus que le budget, sans offre sous le prix du jour ni au-dessus, sur des carnets et des prix du
    // jour tirés d'une suite fixée.
    let [seed, bought] = [1150, 0];
    const next = (n: number) => ((seed = (seed * 48_271) % 2_147_483_647), seed % n);
    for (let round = 0; round < 200; round++) {
      const references: Record<string, number> = { a: 5, b: 9, c: 2 };
      const book = Array.from({ length: 1 + next(8) }, () => {
        const goodId = ['a', 'b', 'c'][next(3)] ?? 'a';
        return ask(goodId, 1 + next(20), next(30), references[goodId] ?? 1);
      });
      const budget = next(600);
      const traded = new Map(
        ['a', 'b', 'c']
          .filter(() => next(4) > 0)
          .map((goodId) => {
            const low = 1 + next(10);
            return [goodId, { low, high: low + next(10) }] as const;
          }),
      );
      const { orders, cost } = stockPurchases(book, budget, traded);
      if (orders.size > 0) bought += 1;
      let served = 0;
      for (const [goodId, order] of orders) {
        let left = order.quantity;
        for (const offer of book
          .filter((each) => each.goodId === goodId && each.price <= order.price)
          .sort((a, b) => a.price - b.price)) {
          const taken = Math.min(left, offer.quantity);
          served += taken * offer.price;
          left -= taken;
        }
        expect(left, `${goodId} servi en entier`).toBe(0);
        expect(order.price, `${goodId} : sous la référence`).toBeLessThan(references[goodId] ?? 0);
        const range = traded.get(goodId);
        expect(range, `${goodId} : échangé dans la journée`).toBeDefined();
        expect(order.price, `${goodId} : au plus le prix du jour`).toBeLessThanOrEqual(
          range?.high ?? 0,
        );
        for (const offer of book.filter((each) => each.goodId === goodId && each.quantity > 0))
          expect(
            offer.price,
            `${goodId} : aucune offre sous le prix du jour`,
          ).toBeGreaterThanOrEqual(range?.low ?? Infinity);
        expect(order.cost, `${goodId} : coût`).toBe(
          book
            .filter((each) => each.goodId === goodId && each.price <= order.price)
            .sort((a, b) => a.price - b.price)
            .reduce(
              (acc, offer) => {
                const taken = Math.min(acc.left, offer.quantity);
                return { left: acc.left - taken, cost: acc.cost + taken * offer.price };
              },
              { left: order.quantity, cost: 0 },
            ).cost,
        );
      }
      expect(served).toBe(cost);
      expect(cost).toBeLessThanOrEqual(budget);
    }
    // Les tirages achètent bien quelque chose : le test n'est pas vide.
    expect(bought).toBeGreaterThan(20);
  });
});
