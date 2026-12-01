import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { seasonOfGameDay } from './clock';
import {
  olympiadGameDays,
  olympiadOfGameDay,
  olympiadsToConclude,
  rankGamesEvent,
  type GamesCandidate,
} from './games';

const days = fc.integer({ min: 1, max: 3_660 });
const gameDay = fc.integer({ min: 0, max: 200_000 });

describe('calendrier des Olympiades (#748)', () => {
  it('exemples : 112 jours depuis le lundi 5 janvier 1970 (jour 4), bornes comprises', () => {
    expect(olympiadGameDays(0, 112)).toEqual({ first: 4, last: 115 });
    expect(olympiadOfGameDay(4, 112)).toBe(0);
    expect(olympiadOfGameDay(115, 112)).toBe(0);
    expect(olympiadOfGameDay(116, 112)).toBe(1);
    expect(olympiadOfGameDay(3, 112)).toBe(-1);
    // Une Olympiade de 16 semaines commence avec une saison de 7 jours.
    expect(seasonOfGameDay(olympiadGameDays(181, 112).first, 7)).toBe(181 * 16);
  });

  it('propriété : chaque jour est dans les bornes de son Olympiade, qui se suivent sans trou', () => {
    fc.assert(
      fc.property(gameDay, days, (day, length) => {
        const olympiad = olympiadOfGameDay(day, length);
        const { first, last } = olympiadGameDays(olympiad, length);
        expect(first <= day && day <= last).toBe(true);
        expect(last - first + 1).toBe(length);
        expect(olympiadGameDays(olympiad + 1, length).first).toBe(last + 1);
      }),
    );
  });

  it('exemples : rien à la première clôture ni dans la même Olympiade ; la précédente à la bascule', () => {
    expect(olympiadsToConclude(null, 116, 112)).toEqual([]);
    expect(olympiadsToConclude(114, 115, 112)).toEqual([]);
    expect(olympiadsToConclude(115, 116, 112)).toEqual([0]);
    expect(olympiadsToConclude(100, 120, 112)).toEqual([0]);
    expect(olympiadsToConclude(100, 400, 112)).toEqual([0, 1, 2]); // longue interruption
    for (const lastDay of [116, 300]) expect(olympiadsToConclude(lastDay, 116, 112)).toEqual([]);
  });

  it('propriété : deux clôtures qui se suivent ne concluent jamais deux fois la même Olympiade', () => {
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: 1, max: 500 }), { minLength: 1, maxLength: 20 }),
        gameDay,
        days,
        (steps, start, length) => {
          let last: number | null = null;
          let day = start;
          const concluded: number[] = [];
          for (const step of steps) {
            concluded.push(...olympiadsToConclude(last, day, length));
            last = day;
            day += step;
          }
          expect(new Set(concluded).size).toBe(concluded.length);
          // Toutes celles finies entre la première et la dernière clôture, sans trou.
          const from = olympiadOfGameDay(start, length);
          const to = olympiadOfGameDay(last ?? start, length);
          expect(concluded).toEqual(Array.from({ length: to - from }, (_, index) => from + index));
        },
      ),
    );
  });
});

const ranks = (count: number) =>
  Array.from({ length: count }, (_, index) => ({
    rewardOboles: (count - index) * 100,
    title: index === 0 ? 'victor' : null,
  }));
const house = (id: string, score: bigint, seniority: number, more = {}) =>
  ({ id, score, seniority, npc: false, excluded: false, ...more }) as GamesCandidate;

describe('classement d’une épreuve (#748)', () => {
  it('exemples : score, puis ancienneté, puis identifiant ; récompense et titre par rang', () => {
    const ranked = rankGamesEvent(
      [
        house('d', 50n, 0),
        house('b', 80n, 3),
        house('c', 80n, 1),
        house('a', 80n, 1),
        house('e', 900n, 4, { npc: true }),
        house('f', 700n, 5, { excluded: true }),
        house('g', 0n, 6),
        house('h', -10n, 7),
      ],
      ranks(3),
    );
    expect(
      ranked.map(({ id, rank, rewardOboles, title }) => [id, rank, rewardOboles, title]),
    ).toEqual([
      ['a', 1, 300, 'victor'],
      ['c', 2, 200, null],
      ['b', 3, 100, null],
    ]);
    // Moins de concurrents que de rangs : les derniers rangs restent vides.
    expect(rankGamesEvent([house('a', 1n, 0)], ranks(3)).map(({ rank }) => rank)).toEqual([1]);
    expect(rankGamesEvent([], ranks(3))).toEqual([]);
    // Score nul ou négatif pour tous : personne.
    expect(rankGamesEvent([house('a', 0n, 0), house('b', -1n, 1)], ranks(3))).toEqual([]);
    expect(() => rankGamesEvent([house('a', 1n, 0), house('a', 2n, 1)], ranks(1))).toThrow(
      RangeError,
    );
  });

  const candidates = fc
    .uniqueArray(
      fc.record({
        id: fc.stringMatching(/^[0-9a-f]{1,4}$/),
        score: fc.bigInt({ min: -(2n ** 40n), max: 2n ** 70n }),
        seniority: fc.integer({ min: 0, max: 20 }),
        npc: fc.boolean(),
        excluded: fc.boolean(),
      }),
      { selector: (candidate) => candidate.id, maxLength: 40 },
    )
    .map((list) =>
      list.map((candidate, index) => (index % 3 === 0 ? { ...candidate, score: 7n } : candidate)),
    );
  const rankCount = fc.integer({ min: 1, max: 10 }); // un tiers de scores égaux, ci-dessus

  it('propriété : ni PNJ, ni exclue, ni score nul ou négatif ; rangs 1…n, au plus un par rang configuré', () => {
    fc.assert(
      fc.property(candidates, rankCount, (list, count) => {
        const ranked = rankGamesEvent(list, ranks(count));
        const eligible = list.filter((c) => !c.npc && !c.excluded && c.score > 0n);
        expect(ranked.length).toBe(Math.min(count, eligible.length));
        expect(ranked.map((place) => place.rank)).toEqual(ranked.map((_, index) => index + 1));
        for (const place of ranked) {
          expect(place.npc || place.excluded || place.score <= 0n).toBe(false);
          expect(place.rewardOboles).toBe(ranks(count)[place.rank - 1]?.rewardOboles);
        }
      }),
    );
  });

  it('propriété : nul n’est devancé par un moins bon, classé ou non (score, ancienneté, identifiant)', () => {
    const better = (a: GamesCandidate, b: GamesCandidate) =>
      a.score !== b.score
        ? a.score > b.score
        : a.seniority !== b.seniority
          ? a.seniority < b.seniority
          : a.id < b.id;
    fc.assert(
      fc.property(candidates, rankCount, (list, count) => {
        const ranked = rankGamesEvent(list, ranks(count));
        for (let index = 1; index < ranked.length; index += 1)
          expect(better(ranked[index - 1] as GamesCandidate, ranked[index] as GamesCandidate)).toBe(
            true,
          );
        const placed = new Set(ranked.map((place) => place.id));
        const last = ranked.at(-1);
        for (const other of list)
          if (!placed.has(other.id) && !other.npc && !other.excluded && other.score > 0n && last)
            expect(better(other, last)).toBe(false);
      }),
    );
  });

  it('propriété : le classement ne dépend pas de l’ordre des concurrents', () => {
    fc.assert(
      fc.property(
        candidates.chain((list) =>
          fc.tuple(fc.constant(list), fc.shuffledSubarray(list, { minLength: list.length })),
        ),
        rankCount,
        ([list, shuffled], count) => {
          expect(rankGamesEvent(shuffled, ranks(count))).toEqual(
            rankGamesEvent(list, ranks(count)),
          );
        },
      ),
    );
  });
});
