import { describe, expect, it } from 'vitest';
import { parseGamesResults, parseHouseNames, parseTitles, rankedHouseIds } from './games';

const row = (extra: object = {}) => ({
  olympiad: 3,
  first_day: 100,
  last_day: 211,
  event: 'sea_hours',
  rank: 1,
  house_id: 'h1',
  city_id: null,
  reward: 0,
  ...extra,
});

describe('palmarès des Jeux (6.6, #749)', () => {
  it("groupe par Olympiade (la plus récente d'abord), épreuve dans l'ordre du jeu, puis rang", () => {
    const olympiads = parseGamesResults([
      row({ rank: 2, house_id: 'h2' }),
      row({ olympiad: 2, first_day: 0, last_day: 99 }),
      row({ event: 'operating_result', rank: 3, house_id: 'h3', reward: 5 }),
      row({ event: 'operating_result', house_id: 'h4' }),
      row({ event: 'festival_spending', house_id: null, city_id: 'c1' }),
      row({ event: 'zzz_new' }),
    ]);
    expect(olympiads?.map((o) => o.olympiad)).toEqual([3, 2]);
    expect(olympiads?.[0]?.events.map((e) => e.event)).toEqual([
      'operating_result',
      'sea_hours',
      'festival_spending',
      'zzz_new',
    ]);
    expect(olympiads?.[0]?.events[0]?.ranks.map((r) => [r.rank, r.houseId, r.reward])).toEqual([
      [1, 'h4', 0],
      [3, 'h3', 5],
    ]);
    expect(olympiads?.[0]).toMatchObject({ firstDay: 100, lastDay: 211 });
    expect(olympiads?.[0]?.events[2]?.ranks[0]).toMatchObject({ cityId: 'c1', houseId: null });
  });

  it('une ligne illisible ou sans concurrent unique rend null, jamais un palmarès faux', () => {
    expect(parseGamesResults([row({ rank: 0 })])).toBeNull();
    expect(parseGamesResults([row({ house_id: null })])).toBeNull();
    expect(parseGamesResults([row({ city_id: 'c1' })])).toBeNull();
    expect(parseGamesResults([row({ reward: -1 })])).toBeNull();
    expect(parseGamesResults('x')).toBeNull();
    expect(parseGamesResults([])).toEqual([]);
  });

  it('ne lit que les maisons classées, sans doublon', () => {
    const olympiads = parseGamesResults([
      row(),
      row({ event: 'operating_result' }),
      row({ event: 'festival_spending', house_id: null, city_id: 'c1' }),
    ]);
    expect(rankedHouseIds(olympiads ?? [])).toEqual(['h1']);
  });

  it("noms de maisons et titres : le plus récent d'abord, null si illisible", () => {
    expect(parseHouseNames([{ id: 'h1', name: 'Acropole' }])?.get('h1')).toBe('Acropole');
    expect(parseHouseNames([{ id: 'h1' }])).toBeNull();
  });
});

describe("titres d'une maison (6.6, #749)", () => {
  const title = (extra: object) => ({
    title: 'victor',
    olympiad: 1,
    event: 'sea_hours',
    rank: 1,
    ...extra,
  });
  it("le plus récent d'abord, puis l'épreuve et le rang ; null si illisible", () => {
    expect(
      parseTitles([
        title({}),
        title({ olympiad: 4, title: 'laureate', rank: 2 }),
        title({ event: 'operating_result' }),
      ])?.map((t) => [t.olympiad, t.event]),
    ).toEqual([
      [4, 'sea_hours'],
      [1, 'operating_result'],
      [1, 'sea_hours'],
    ]);
    expect(parseTitles([title({ rank: 0 })])).toBeNull();
    expect(parseTitles([])).toEqual([]);
  });
});
