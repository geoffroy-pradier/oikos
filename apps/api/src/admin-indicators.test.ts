import { describe, expect, it } from 'vitest';
import { judge } from './admin-indicators';

describe('judge', () => {
  const min = { bound: 'min', target: 4_000 } as const;
  const max = { bound: 'max', target: 100_000 } as const;

  it('une cible minimale est tenue à valeur égale, manquée en deçà, comparée sans arrondi', () => {
    expect(judge(min, 2, 5, 10_000)).toBe('met');
    expect(judge(min, 1, 3, 10_000)).toBe('missed');
    // 3 999,6 points de base s'arrondiraient à 4 000 : la cible n'est pourtant pas atteinte.
    expect(judge(min, 99_999, 250_000, 10_000)).toBe('missed');
  });

  it('une cible maximale est tenue strictement en deçà (« moins de »)', () => {
    expect(judge(max, 69_999, 1, 1)).toBe('met');
    expect(judge(max, 100_000, 1, 1)).toBe('missed');
    expect(judge(max, 70_000, 8, 1)).toBe('met');
  });

  it('sans joueur à compter, la mesure est inconnue, ni tenue ni manquée', () => {
    expect(judge(min, 0, 0, 10_000)).toBe('unknown');
    expect(judge(max, 0, 0, 1)).toBe('unknown');
  });
});
