import { describe, expect, it } from 'vitest';
import { ONBOARDING, onboardingSchema } from './onboarding';

describe('accueil guidé (#1473)', () => {
  it('compte une étape par geste, dans l’ordre : acquérir un site, récolter, vendre', () => {
    expect(ONBOARDING.steps.map((step) => step.id)).toEqual(['acquireSite', 'harvest', 'sell']);
    expect(ONBOARDING.steps.map((step) => step.condition.kind)).toEqual([
      'sitesAtLeast',
      'goodsHeld',
      'saleMade',
    ]);
    expect(ONBOARDING.minutes).toBe(15);
  });

  it('refuse un identifiant en double, une condition inconnue ou un champ en trop', () => {
    const step = { id: 'a', screen: 'sites', condition: { kind: 'goodsHeld' } };
    const make = (steps: unknown[], extra = {}) =>
      onboardingSchema.safeParse({ minutes: 15, steps, ...extra }).success;
    expect(make([step])).toBe(true);
    expect(make([step, step])).toBe(false);
    expect(make([{ ...step, condition: { kind: 'other' } }])).toBe(false);
    expect(make([{ ...step, screen: 'moon' }])).toBe(false);
    expect(make([step], { surprise: 1 })).toBe(false);
    expect(make([])).toBe(false);
  });
});
