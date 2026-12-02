import { describe, expect, it } from 'vitest';
import { INITIAL_CONFIG, validateConfig } from './index';

const fieldsOf = (conflicts: unknown) => {
  const result = validateConfig({ ...(structuredClone(INITIAL_CONFIG) as object), conflicts });
  return result.ok ? [] : result.errors.map((error) => error.split(':')[0]);
};
const valid = { supplyGoodIds: ['wheat', 'wine'], tributeShareBps: 1000, honorGain: 5 };

describe('contributions aux conflits et tribut (6.5, 5.5 ; #742)', () => {
  it('ouverts depuis #765 : vivres de la table, tribut du dixième du trésor, Timè d’une liturgie accomplie', () => {
    const result = validateConfig(structuredClone(INITIAL_CONFIG));
    if (!result.ok) throw new Error(result.errors.join('\n'));
    const conflicts = result.config.conflicts;
    expect(conflicts?.supplyGoodIds).toEqual([
      'wheat',
      'flour',
      'bread',
      'barley',
      'barley_cakes',
      'fish',
      'salted_fish',
      'salt',
      'olive_oil',
      'wine',
    ]);
    expect(conflicts?.tributeShareBps).toBe(1_000);
    expect(conflicts?.honorGain).toBe(result.config.liturgies?.honorGain);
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
