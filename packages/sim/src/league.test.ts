import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { leagueTreasuryShares } from './league';

const shares = (totalOboles: number, lastCityIds: string[], hegemonCityId: string) =>
  leagueTreasuryShares({ totalOboles: BigInt(totalOboles), lastCityIds, hegemonCityId });

describe('trésor d’une ligue dissoute (6.5 ; #738)', () => {
  it('parts égales à l’obole inférieure, le reste à l’hégémon', () => {
    expect(shares(1001, ['a', 'b', 'c'], 'a')).toEqual([
      { cityId: 'a', oboles: 335 },
      { cityId: 'b', oboles: 333 },
      { cityId: 'c', oboles: 333 },
    ]);
    expect(shares(1001, ['b'], 'a')).toEqual([{ cityId: 'b', oboles: 1001 }]);
    expect(shares(1000, ['a', 'b'], 'c')).toEqual([
      { cityId: 'a', oboles: 500 },
      { cityId: 'b', oboles: 500 },
    ]);
    // L'hégémon est parti : le reste va à la première des dernières cités par identifiant, jamais à lui.
    expect(shares(1001, ['c', 'b'], 'a')).toEqual([
      { cityId: 'c', oboles: 500 },
      { cityId: 'b', oboles: 501 },
    ]);
  });

  it('cas limites : trésor vide, trésor plus petit que le nombre de cités, aucune dernière cité', () => {
    expect(shares(0, ['a', 'b'], 'a')).toEqual([]);
    expect(shares(1, ['a', 'b', 'c'], 'b')).toEqual([{ cityId: 'b', oboles: 1 }]);
    expect(shares(2, ['c', 'b', 'a'], 'd')).toEqual([{ cityId: 'a', oboles: 2 }]);
    expect(shares(7, [], 'a')).toEqual([{ cityId: 'a', oboles: 7 }]);
    expect(shares(Number.MAX_SAFE_INTEGER, ['a', 'b'], 'a')).toEqual([
      { cityId: 'a', oboles: 4503599627370496 },
      { cityId: 'b', oboles: 4503599627370495 },
    ]);
    expect(() => shares(-1, ['a'], 'a')).toThrow(RangeError);
    expect(() => shares(1, ['a', 'a'], 'a')).toThrow(RangeError);
  });

  it('propriétés : tout le trésor est versé aux dernières cités, rien de nul ni de négatif, le reste sous le nombre de cités', () => {
    const cities = ['a', 'b', 'c', 'd', 'e', 'f'];
    fc.assert(
      fc.property(
        fc.bigInt({ min: 0n, max: BigInt(Number.MAX_SAFE_INTEGER) }),
        fc.subarray(cities, { maxLength: 5 }),
        fc.constantFrom(...cities),
        (totalOboles, lastCityIds, hegemonCityId) => {
          const result = leagueTreasuryShares({ totalOboles, lastCityIds, hegemonCityId });
          expect(result.reduce((sum, share) => sum + BigInt(share.oboles), 0n)).toBe(totalOboles);
          expect(result.every((share) => share.oboles > 0)).toBe(true);
          expect(new Set(result.map((share) => share.cityId)).size).toBe(result.length);
          const n = BigInt(lastCityIds.length);
          const each = n === 0n ? 0n : totalOboles / n;
          const rest = totalOboles - each * n;
          if (n > 0n) expect(rest < n).toBe(true);
          // Le reste va à l'hégémon s'il est parmi les dernières cités, sinon à la plus petite ; tout à lui sans elles.
          const heir =
            n === 0n || lastCityIds.includes(hegemonCityId)
              ? hegemonCityId
              : [...lastCityIds].sort()[0];
          for (const share of result) {
            if (n > 0n) expect(lastCityIds).toContain(share.cityId);
            expect(BigInt(share.oboles)).toBe(
              (lastCityIds.includes(share.cityId) ? each : 0n) +
                (share.cityId === heir ? rest : 0n),
            );
          }
        },
      ),
    );
  });
});
