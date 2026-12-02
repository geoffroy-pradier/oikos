import { describe, expect, it } from 'vitest';
import { GAMES_CITY_EVENTS, GAMES_EVENTS, INITIAL_CONFIG, validateConfig } from './index';

const base = () => structuredClone(INITIAL_CONFIG) as Record<string, unknown>;
const fieldsOf = (games: unknown) => {
  const result = validateConfig({ ...base(), games });
  return result.ok ? [] : [...new Set(result.errors.map((error) => error.split(':')[0]))];
};
const rank = (rewardOboles: number, title: string | null = null) => ({ rewardOboles, title });

describe('Jeux de l’Olympiade (6.6, #748)', () => {
  it('la configuration initiale : une Olympiade de 112 jours, 3 000, 1 500 et 750 oboles aux trois rangs de chaque épreuve (#765)', () => {
    const result = validateConfig(INITIAL_CONFIG);
    if (!result.ok) throw new Error(result.errors.join('\n'));
    const games = result.config.games;
    expect(games?.olympiadDays).toBe(112);
    expect(games?.events.map((event) => event.id).sort()).toEqual([...GAMES_EVENTS].sort());
    for (const event of games?.events ?? [])
      expect(event.ranks).toEqual([
        rank(3_000, 'victor'),
        rank(1_500, 'laureate'),
        rank(750, 'laureate'),
      ]);
  });

  it('une version publiée avant les Jeux reste lisible, sans section', () => {
    const older = base();
    delete older['games'];
    const result = validateConfig(older);
    if (!result.ok) throw new Error(result.errors.join('\n'));
    expect(result.config.games).toBeUndefined();
  });

  it('épreuves connues, chacune une fois, d’un à dix rangs', () => {
    const all = GAMES_EVENTS.map((id) => ({ id, ranks: [rank(100, 'victor'), rank(0)] }));
    expect(fieldsOf({ olympiadDays: 112, events: all })).toEqual([]);
    expect(GAMES_CITY_EVENTS.every((id) => GAMES_EVENTS.includes(id))).toBe(true);
    expect(fieldsOf({ olympiadDays: 112, events: [] })).toEqual([]);
    expect(fieldsOf({ olympiadDays: 112, events: [all[0], all[0]] })).toEqual(['games.events']);
    expect(
      fieldsOf({ olympiadDays: 112, events: [{ id: 'chariot_race', ranks: [rank(1)] }] }),
    ).toEqual(['games.events[0].id']);
    const sea = (count: number) => ({
      olympiadDays: 112,
      events: [{ id: 'sea_hours', ranks: Array.from({ length: count }, () => rank(0)) }],
    });
    for (const count of [0, 11]) expect(fieldsOf(sea(count))).toEqual(['games.events[0].ranks']);
    expect(fieldsOf(sea(10))).toEqual([]);
  });

  it('durée, récompense et titre bornés', () => {
    const one = (ranks: unknown[], olympiadDays = 112) => ({
      olympiadDays,
      events: [{ id: 'operating_result', ranks }],
    });
    for (const days of [0, 3_661, 1.5])
      expect(fieldsOf(one([rank(0)], days))).toEqual(['games.olympiadDays']);
    expect(fieldsOf(one([rank(0)], 1))).toEqual([]);
    expect(fieldsOf(one([rank(0)], 3_660))).toEqual([]);
    for (const reward of [-1, 0.5, Number.MAX_SAFE_INTEGER + 1])
      expect(fieldsOf(one([rank(reward)]))).toEqual(['games.events[0].ranks[0].rewardOboles']);
    expect(fieldsOf(one([rank(Number.MAX_SAFE_INTEGER)]))).toEqual([]);
    for (const title of ['', 'Victor', '1st', 'a'.repeat(33), 'olympic victor'])
      expect(fieldsOf(one([rank(0, title)]))).toEqual(['games.events[0].ranks[0].title']);
    expect(fieldsOf(one([rank(0, 'a'.repeat(32))]))).toEqual([]);
    expect(fieldsOf(one([{ rewardOboles: 0 }]))).toEqual(['games.events[0].ranks[0].title']);
  });
});
