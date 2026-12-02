import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  conflictScores,
  conflictTribute,
  conflictWinner,
  contributionValue,
  embargoedPortDuesCoefficientBps,
} from './conflict';

// Petits trésors fréquents : une part d'une obole exactement est souvent tirée.
const balance = fc.oneof(fc.bigInt({ min: 0n, max: 20n }), fc.bigInt({ min: 0n, max: 10n ** 12n }));
/** Cités distinctes, réparties entre vaincues et victorieuses. */
const camps = fc
  .uniqueArray(fc.stringMatching(/^[0-9a-f]{4}$/), { minLength: 1, maxLength: 10 })
  .chain((ids) =>
    fc.integer({ min: 0, max: ids.length - 1 }).chain((cut) =>
      fc.record({
        losers: fc
          .tuple(...ids.slice(0, cut).map(() => balance))
          .map((balances) =>
            balances.map((value, index) => ({ cityId: ids[index] as string, balance: value })),
          ),
        winnerCityIds: fc.constant(ids.slice(cut)),
        shareBps: fc.integer({ min: 0, max: 10_000 }),
      }),
    ),
  );

describe('valeur d’une contribution (6.5 ; #742)', () => {
  it('oboles, vivres au prix de référence, galères au prix de leur classe', () => {
    expect(
      contributionValue({
        oboles: 100,
        supplies: [
          { quantity: 3, referencePriceOboles: 7 },
          { quantity: 2, referencePriceOboles: 50 },
        ],
        galleys: [{ purchaseCostOboles: 4000 }],
      }),
    ).toEqual({ oboles: 100, suppliesOboles: 121, galleysOboles: 4000, valueOboles: 4221 });
    expect(contributionValue({ oboles: 0, supplies: [], galleys: [] }).valueOboles).toBe(0);
  });

  it('refuse ce qui sort des entiers sûrs, ou une quantité négative', () => {
    const huge = { quantity: Number.MAX_SAFE_INTEGER, referencePriceOboles: 2 };
    expect(() => contributionValue({ oboles: 0, supplies: [huge], galleys: [] })).toThrow(
      RangeError,
    );
    expect(() =>
      contributionValue({
        oboles: Number.MAX_SAFE_INTEGER,
        supplies: [],
        galleys: [{ purchaseCostOboles: 1 }],
      }),
    ).toThrow(RangeError);
    const negative = { quantity: -1, referencePriceOboles: 2 };
    expect(() => contributionValue({ oboles: 1, supplies: [negative], galleys: [] })).toThrow(
      RangeError,
    );
  });

  it('propriété : la valeur est la somme de ses parts, au moins les oboles', () => {
    const part = fc.integer({ min: 0, max: 1_000_000 });
    fc.assert(
      fc.property(
        part,
        fc.array(fc.record({ quantity: part, referencePriceOboles: part }), { maxLength: 5 }),
        fc.array(fc.record({ purchaseCostOboles: part }), { maxLength: 5 }),
        (oboles, supplies, galleys) => {
          const value = contributionValue({ oboles, supplies, galleys });
          expect(value.valueOboles).toBe(value.oboles + value.suppliesOboles + value.galleysOboles);
          expect(value.oboles).toBe(oboles);
          expect(value.valueOboles).toBeGreaterThanOrEqual(oboles);
        },
      ),
    );
  });
});

describe('score et vainqueur (6.5 ; #742)', () => {
  it('le camp au plus fort score gagne au terme ; égalité ou paix : aucun vainqueur', () => {
    const scores = conflictScores([
      { side: 'declarer', valueOboles: 30n },
      { side: 'target', valueOboles: 20n },
      { side: 'target', valueOboles: 15n },
    ]);
    expect(scores).toEqual({ declarer: 30n, target: 35n });
    expect(conflictWinner('expired', scores)).toBe('target');
    expect(conflictWinner('peace', scores)).toBeNull();
    expect(conflictWinner('expired', { declarer: 0n, target: 0n })).toBeNull();
    expect(() => conflictScores([{ side: 'target', valueOboles: 0n }])).toThrow(RangeError);
  });

  it('propriété : le vainqueur ne dépend que des scores, symétriquement', () => {
    fc.assert(
      fc.property(balance, balance, (a, b) => {
        const winner = conflictWinner('expired', { declarer: a, target: b });
        const mirrored = conflictWinner('expired', { declarer: b, target: a });
        expect(winner === null).toBe(a === b);
        if (winner !== null) expect(mirrored).toBe(winner === 'declarer' ? 'target' : 'declarer');
      }),
    );
  });
});

describe('tribut (6.5, 5.5 ; #742)', () => {
  it('une part bornée de chaque trésor vaincu, à parts égales aux victorieuses, le reste à la première', () => {
    expect(
      conflictTribute({
        losers: [
          { cityId: 'c', balance: 1005n },
          { cityId: 'd', balance: 9n },
          { cityId: 'e', balance: 0n },
        ],
        winnerCityIds: ['b', 'a'],
        shareBps: 1000,
      }),
    ).toEqual({
      paid: [{ cityId: 'c', oboles: 100 }],
      received: [
        { cityId: 'b', oboles: 50 },
        { cityId: 'a', oboles: 50 },
      ],
      totalOboles: 100,
    });
    const odd = conflictTribute({
      losers: [{ cityId: 'c', balance: 3n }],
      winnerCityIds: ['b', 'a'],
      shareBps: 10_000,
    });
    expect(odd.received).toEqual([
      { cityId: 'b', oboles: 1 },
      { cityId: 'a', oboles: 2 },
    ]);
  });

  it('trésor vide, part nulle ou aucune victorieuse : aucun tribut', () => {
    const none = { paid: [], received: [], totalOboles: 0 };
    const loser = { cityId: 'c', balance: 0n };
    expect(conflictTribute({ losers: [loser], winnerCityIds: ['a'], shareBps: 5000 })).toEqual(
      none,
    );
    const rich = { cityId: 'c', balance: 10n ** 9n };
    expect(conflictTribute({ losers: [rich], winnerCityIds: ['a'], shareBps: 0 })).toEqual(none);
    expect(conflictTribute({ losers: [rich], winnerCityIds: [], shareBps: 5000 })).toEqual(none);
  });

  it('refuse une cité dans les deux camps, un trésor négatif ou une part hors bornes', () => {
    const loser = { cityId: 'a', balance: 10n };
    expect(() => conflictTribute({ losers: [loser], winnerCityIds: ['a'], shareBps: 1 })).toThrow(
      RangeError,
    );
    const negative = { cityId: 'c', balance: -1n };
    expect(() =>
      conflictTribute({ losers: [negative], winnerCityIds: ['a'], shareBps: 1 }),
    ).toThrow(RangeError);
    for (const shareBps of [-1, 10_001, 0.5])
      expect(() => conflictTribute({ losers: [loser], winnerCityIds: ['b'], shareBps })).toThrow(
        RangeError,
      );
  });

  it('propriété : conservation, bornes, aucun trésor négatif, ordre des cités sans effet', () => {
    fc.assert(
      fc.property(camps, ({ losers, winnerCityIds, shareBps }) => {
        const tribute = conflictTribute({ losers, winnerCityIds, shareBps });
        const paid = tribute.paid.reduce((sum, share) => sum + share.oboles, 0);
        const received = tribute.received.reduce((sum, share) => sum + share.oboles, 0);
        // Rien n'est créé ni détruit.
        expect(paid).toBe(tribute.totalOboles);
        expect(received).toBe(winnerCityIds.length > 0 ? paid : 0);
        for (const share of tribute.paid) {
          const before = losers.find((loser) => loser.cityId === share.cityId)?.balance ?? -1n;
          expect(share.oboles).toBeGreaterThan(0);
          // Au plus la part du trésor, jamais au-delà : le trésor reste positif ou nul.
          expect(BigInt(share.oboles) * 10_000n).toBeLessThanOrEqual(before * BigInt(shareBps));
          expect(before - BigInt(share.oboles)).toBeGreaterThanOrEqual(0n);
          // À l'obole inférieure : une obole de plus dépasserait la part.
          expect(BigInt(share.oboles + 1) * 10_000n).toBeGreaterThan(before * BigInt(shareBps));
        }
        // Chaque cité vaincue dont la part atteint une obole la verse.
        const due = losers.filter((l) => (l.balance * BigInt(shareBps)) / 10_000n > 0n);
        const expected = winnerCityIds.length > 0 ? due.map((loser) => loser.cityId) : [];
        expect(tribute.paid.map((share) => share.cityId)).toEqual(expected);
        for (const share of tribute.received) expect(winnerCityIds).toContain(share.cityId);
        // Parts égales, à une part de reste près pour la première victorieuse.
        const amounts = tribute.received.map((share) => share.oboles);
        if (amounts.length > 1)
          expect(Math.max(...amounts) - Math.min(...amounts)).toBeLessThan(winnerCityIds.length);
        const shuffled = conflictTribute({
          losers: [...losers].reverse(),
          winnerCityIds: [...winnerCityIds].reverse(),
          shareBps,
        });
        const sorted = (shares: { cityId: string; oboles: number }[]) =>
          [...shares].sort((a, b) => (a.cityId < b.cityId ? -1 : 1));
        expect(sorted(shuffled.paid)).toEqual(sorted(tribute.paid));
        expect(sorted(shuffled.received)).toEqual(sorted(tribute.received));
      }),
    );
  });
});

describe('droit de port sous embargo (6.5, 5.6 ; #742)', () => {
  it('majoré, arrondi au point supérieur, comme la base', () => {
    expect(embargoedPortDuesCoefficientBps(10_000, 5000)).toBe(15_000);
    expect(embargoedPortDuesCoefficientBps(1, 5000)).toBe(2);
    expect(embargoedPortDuesCoefficientBps(0, 5000)).toBe(0);
    expect(embargoedPortDuesCoefficientBps(12_345, 0)).toBe(12_345);
    expect(embargoedPortDuesCoefficientBps(100_000, 10_000)).toBe(200_000);
    expect(() => embargoedPortDuesCoefficientBps(10_000, 10_001)).toThrow(RangeError);
  });
});
