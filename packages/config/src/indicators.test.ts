import { describe, expect, it } from 'vitest';
import { DEFAULT_INDICATORS, INITIAL_CONFIG, validateConfig, type GameConfig } from './index';

const initial = () => structuredClone(INITIAL_CONFIG) as Partial<GameConfig>;
const errors = (patch: Record<string, unknown>) => {
  const result = validateConfig({ ...initial(), indicators: { ...DEFAULT_INDICATORS, ...patch } });
  return result.ok ? [] : result.errors;
};

describe('indicateurs de réussite (#1488)', () => {
  it('une version publiée avant eux reste lisible, avec les cibles de la spécification 18', () => {
    const older = initial();
    delete older.indicators;
    const result = validateConfig(older);
    if (!result.ok) throw new Error(result.errors.join('\n'));
    expect(result.config.indicators).toEqual({
      windowDays: 7,
      costWindowDays: 30,
      retention: [
        { days: 1, minBps: 4_000 },
        { days: 7, minBps: 2_000 },
        { days: 30, minBps: 1_000 },
      ],
      sessionsPerActivePlayerPerDayMin: 3,
      votedOrWroteMinBps: 5_000,
      contractMinBps: 3_000,
      payingMinBps: 300,
      aiCostMaxMicroEuros: 100_000,
    });
    expect(Object.isFrozen(DEFAULT_INDICATORS)).toBe(true);
  });

  it('la configuration initiale les porte explicitement', () => {
    const result = validateConfig(INITIAL_CONFIG);
    if (!result.ok) throw new Error(result.errors.join('\n'));
    expect((INITIAL_CONFIG as Partial<GameConfig>).indicators).toEqual(result.config.indicators);
  });

  it('refuse une part au-delà de 100 %, un délai doublé et une fenêtre nulle', () => {
    expect(errors({ payingMinBps: 10_001 })).toEqual([
      expect.stringMatching(/^indicators\.payingMinBps: /),
    ]);
    expect(
      errors({
        retention: [
          { days: 1, minBps: 4_000 },
          { days: 1, minBps: 2_000 },
        ],
      }),
    ).toEqual([expect.stringMatching(/^indicators\.retention: duplicate days/)]);
    expect(errors({ retention: [] })).toEqual([expect.stringMatching(/^indicators\.retention: /)]);
    expect(errors({ windowDays: 0 })).toEqual([expect.stringMatching(/^indicators\.windowDays: /)]);
  });
});
