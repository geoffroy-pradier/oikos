import { afterEach, describe, expect, it, vi } from 'vitest';
import { hideOnboarding, onboardingHidden, onboardingProgress } from './onboarding';

const none = { sites: [], inventories: [], orders: [] };

describe('étapes de l’accueil (#1473)', () => {
  it('une maison neuve a son site de départ : la première étape reste à faire', () => {
    const progress = onboardingProgress({ ...none, sites: [{ id: 's1' }] });
    expect(progress.steps.map((entry) => entry.done)).toEqual([false, false, false]);
    expect(progress.current?.id).toBe('acquireSite');
  });

  it('un deuxième site accomplit l’étape 1, un bien en stock l’étape 2', () => {
    const sites = [{ id: 's1' }, { id: 's2' }];
    expect(onboardingProgress({ ...none, sites }).current?.id).toBe('harvest');
    const stocked = onboardingProgress({ ...none, sites, inventories: [{ id: 'i1' }] });
    expect(stocked.steps.map((entry) => entry.done)).toEqual([true, true, false]);
    expect(stocked.current?.id).toBe('sell');
  });

  it('seule une vente servie, en tout ou en partie, compte : ni un achat, ni un ordre intact', () => {
    const base = { sites: [{}, {}], inventories: [{}] };
    const sold = (orders: { side: string; quantity: number; remaining: number }[]) =>
      onboardingProgress({ ...base, orders }).current;
    expect(sold([{ side: 'sell', quantity: 10, remaining: 10 }])?.id).toBe('sell');
    expect(sold([{ side: 'buy', quantity: 10, remaining: 0 }])?.id).toBe('sell');
    expect(sold([{ side: 'sell', quantity: 10, remaining: 7 }])).toBeNull();
    expect(sold([{ side: 'sell', quantity: 10, remaining: 0 }])).toBeNull();
  });
});

describe('bandeau masqué', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('se mémorise par maison', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => store.set(key, value),
      },
    });
    expect(onboardingHidden('h1')).toBe(false);
    hideOnboarding('h1');
    expect(onboardingHidden('h1')).toBe(true);
    expect(onboardingHidden('h2')).toBe(false);
  });

  it('sans stockage, le bandeau reste affiché et masquer ne plante pas', () => {
    vi.stubGlobal('window', {
      get localStorage(): never {
        throw new Error('refusé');
      },
    });
    expect(onboardingHidden('h1')).toBe(false);
    expect(() => hideOnboarding('h1')).not.toThrow();
  });
});
