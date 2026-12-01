import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { hegemonOutcome, hegemonTermStartDay, leagueTreasuryShares } from './league';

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

describe('élection de l’hégémon (6.5 ; #739)', () => {
  const outcome = (votes: Record<string, number>, hegemonCityId = 'h') =>
    hegemonOutcome({ votes, hegemonCityId });

  it('la cité seule en tête est élue ; une égalité, sans bulletin comprise, garde l’hégémon', () => {
    expect(outcome({ a: 2, b: 1 })).toEqual({
      outcome: 'elected',
      cityId: 'a',
      votes: 2,
      ballots: 3,
    });
    expect(outcome({ h: 3, a: 1 })).toEqual({
      outcome: 'elected',
      cityId: 'h',
      votes: 3,
      ballots: 4,
    });
    expect(outcome({ a: 2, b: 2, h: 1 })).toEqual({
      outcome: 'tie',
      cityId: 'h',
      votes: 1,
      ballots: 5,
    });
    expect(outcome({ a: 1, b: 1 })).toEqual({ outcome: 'tie', cityId: 'h', votes: 0, ballots: 2 });
    expect(outcome({})).toEqual({ outcome: 'tie', cityId: 'h', votes: 0, ballots: 0 });
    expect(() => outcome({ a: 0 })).toThrow(RangeError);
    expect(() => outcome({ a: 1.5 })).toThrow(RangeError);
  });

  it('propriétés : l’hégémon est l’élu seul en tête ou le sortant, et tout bulletin compté une fois', () => {
    fc.assert(
      fc.property(
        fc.dictionary(fc.constantFrom('a', 'b', 'c', 'd', 'h'), fc.integer({ min: 1, max: 5 })),
        (votes) => {
          const result = outcome(votes);
          const counts = Object.values(votes);
          expect(result.ballots).toBe(counts.reduce((sum, value) => sum + value, 0));
          expect(result.votes).toBe(votes[result.cityId] ?? 0);
          const top = Math.max(0, ...counts);
          const alone = counts.filter((value) => value === top).length === 1;
          expect(result.outcome).toBe(alone ? 'elected' : 'tie');
          if (alone) expect(result.votes).toBe(top);
          else expect(result.cityId).toBe('h');
          // L'ordre des cités ne change rien.
          expect(outcome(Object.fromEntries(Object.entries(votes).reverse()))).toEqual(result);
        },
      ),
    );
  });

  it('calendrier : mandats enchaînés, le premier un mandat après la première clôture, un vote manqué rouvert entier', () => {
    const start = (gameDay: number, previousTermEndDay: number | null) =>
      hegemonTermStartDay({ gameDay, previousTermEndDay, termDays: 28, votingDays: 3 });
    expect(start(10, null)).toBe(38);
    expect(start(10, 38)).toBe(38);
    expect(start(35, 38)).toBe(38);
    expect(start(36, 38)).toBe(39);
    expect(start(50, 38)).toBe(53);
    expect(
      hegemonTermStartDay({ gameDay: 4, previousTermEndDay: null, termDays: 1, votingDays: 1 }),
    ).toBe(5);
    expect(() =>
      hegemonTermStartDay({ gameDay: 4, previousTermEndDay: null, termDays: 2, votingDays: 3 }),
    ).toThrow(RangeError);
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 10_000 }),
        fc.option(fc.integer({ min: 0, max: 10_000 })),
        fc.integer({ min: 1, max: 366 }),
        fc.integer({ min: 1, max: 366 }),
        (gameDay, previousTermEndDay, a, b) => {
          const [votingDays, termDays] = a <= b ? [a, b] : [b, a];
          const day = hegemonTermStartDay({ gameDay, previousTermEndDay, termDays, votingDays });
          // Le vote s'ouvre au plus tôt à cette clôture, et dure toujours ses jours entiers.
          expect(day - votingDays).toBeGreaterThanOrEqual(gameDay);
          if (previousTermEndDay === null) expect(day).toBe(gameDay + termDays);
          else if (previousTermEndDay - votingDays >= gameDay) expect(day).toBe(previousTermEndDay);
          else expect(day).toBe(gameDay + votingDays);
        },
      ),
    );
  });
});
