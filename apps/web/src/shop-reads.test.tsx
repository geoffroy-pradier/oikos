// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

// Lecture de la majorité (9, #750) : seul un fuseau de jeu lu et une naissance lisible donnent un acheteur.
const state = vi.hoisted(() => ({
  birth: { rows: null as unknown, failed: false },
  clock: { rules: null as unknown, failed: false },
}));
const reload = () => Promise.resolve([]);
vi.mock('./data', () => ({
  useRows: () => ({ ...state.birth, reload }),
  useClockRules: () => ({ ...state.clock, reload }),
}));
vi.mock('./game-time', () => ({ useGameTime: () => new Date('2026-12-02T12:00:00Z') }));
const { useBuyer } = await import('./shop-reads');

const read = (birth: unknown, clock: unknown, clockFailed = false) => {
  state.birth = { rows: birth, failed: false };
  state.clock = { rules: clock, failed: clockFailed };
  return renderHook(() => useBuyer()).result.current;
};
const paris = { clock: { dailyCloseHour: 4, timezone: 'Europe/Paris' } };

describe('useBuyer (#755)', () => {
  it('une naissance lisible et un fuseau donnent l’acheteur, majeur ou non', () => {
    expect(read([{ birth_year: 2000, birth_month: 3 }], paris)).toMatchObject({
      buyer: 'adult',
      state: 'ready',
    });
    expect(read([{ birth_year: 2011, birth_month: 1 }], paris)).toMatchObject({
      buyer: 'minor',
      state: 'ready',
    });
    expect(read([], paris)).toMatchObject({ buyer: 'undeclared', state: 'ready' });
  });
  it('une horloge sans fuseau est une lecture en échec, jamais un acheteur', () => {
    expect(read([{ birth_year: 2000, birth_month: 3 }], { clock: null })).toMatchObject({
      buyer: null,
      state: 'failed',
    });
  });
  it('une horloge en échec est une lecture en échec', () => {
    expect(read([{ birth_year: 2000, birth_month: 3 }], null, true)).toMatchObject({
      buyer: null,
      state: 'failed',
    });
  });
  it('une naissance illisible est une lecture en échec ; en cours, elle se charge', () => {
    expect(read([{ birth_year: 'x' }], paris)).toMatchObject({ buyer: null, state: 'failed' });
    expect(read(null, paris)).toMatchObject({ buyer: null, state: 'loading' });
  });
});
