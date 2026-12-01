import { describe, expect, it } from 'vitest';
import { domainEventSchema } from './events';
import { GAMES_EVENTS, gamesConcludedSchema } from './games';

describe('Jeux de l’Olympiade (#748)', () => {
  it('GamesConcluded se relit tel qu’il est écrit, par son schéma comme par l’union', () => {
    const result = {
      resultId: '01900000-0000-7000-8000-0000000748a0',
      event: 'operating_result' as const,
      rank: 1,
      houseId: '01900000-0000-7000-8000-0000000748a1',
      cityId: null,
      reward: 500,
      title: 'victor',
    };
    const concluded = {
      type: 'GamesConcluded' as const,
      payload: {
        worldId: '01900000-0000-7000-8000-0000000748f0',
        olympiad: 185,
        firstDay: 20_724,
        lastDay: 20_835,
        results: [result],
      },
    };
    const written = JSON.parse(JSON.stringify(concluded)) as unknown;
    expect(gamesConcludedSchema.parse(written)).toEqual(concluded);
    expect(domainEventSchema.parse(written)).toEqual(concluded);
    const bad = (patch: Record<string, unknown>) =>
      domainEventSchema.safeParse({
        ...concluded,
        payload: { ...concluded.payload, results: [{ ...result, ...patch }] },
      }).success;
    expect(bad({ reward: -1 })).toBe(false);
    expect(bad({ reward: 0.5 })).toBe(false);
    expect(bad({ rank: 0 })).toBe(false);
    expect(bad({ rank: 11 })).toBe(false);
    expect(bad({ event: 'chariot_race' })).toBe(false);
    expect(bad({ title: 'Vainqueur' })).toBe(false);
    expect(bad({ score: 1 })).toBe(false);
    expect(bad({ title: null, reward: 0 })).toBe(true);
  });

  it('les épreuves sont une liste fermée de codes de la base', () => {
    expect(GAMES_EVENTS).toEqual([
      'operating_result',
      'sea_hours',
      'liturgy_spending',
      'festival_spending',
    ]);
  });
});
