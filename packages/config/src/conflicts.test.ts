import { describe, expect, it } from 'vitest';
import { INITIAL_CONFIG, validateConfig } from './index';

const fieldsOf = (conflicts: unknown) => {
  const result = validateConfig({ ...(structuredClone(INITIAL_CONFIG) as object), conflicts });
  return result.ok ? [] : result.errors.map((error) => error.split(':')[0]);
};
const valid = { supplyGoodIds: ['wheat', 'wine'], tributeShareBps: 1000, honorGain: 5 };

describe('contributions aux conflits et tribut (6.5, 5.5 ; #742)', () => {
  it('neutres au départ : la configuration initiale n’ouvre aucune contribution', () => {
    const result = validateConfig(structuredClone(INITIAL_CONFIG));
    if (!result.ok) throw new Error(result.errors.join('\n'));
    expect(result.config.conflicts).toBeUndefined();
  });

  it('vivres du catalogue, chacun une fois ; tribut en points de base ; Timè positive ou nulle', () => {
    expect(fieldsOf(valid)).toEqual([]);
    expect(fieldsOf({ ...valid, supplyGoodIds: [], tributeShareBps: 0, honorGain: 0 })).toEqual([]);
    expect(fieldsOf({ ...valid, tributeShareBps: 10_000 })).toEqual([]);
    expect(fieldsOf({ ...valid, supplyGoodIds: ['wheat', 'ambrosia'] })).toEqual([
      'conflicts.supplyGoodIds[1]',
    ]);
    expect(fieldsOf({ ...valid, supplyGoodIds: ['wine', 'wine'] })).toEqual([
      'conflicts.supplyGoodIds[1]',
    ]);
    for (const tributeShareBps of [-1, 10_001, 2.5])
      expect(fieldsOf({ ...valid, tributeShareBps })).toEqual(['conflicts.tributeShareBps']);
    expect(fieldsOf({ ...valid, honorGain: -1 })).toEqual(['conflicts.honorGain']);
    expect(fieldsOf({ ...valid, mercenaries: true })).toEqual(['conflicts']);
  });
});
