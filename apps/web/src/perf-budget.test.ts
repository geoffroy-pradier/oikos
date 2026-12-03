import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { PERFORMANCE_BUDGET, type PerformanceBudget } from '@oikos/config/client';
import { describe, expect, it, vi } from 'vitest';
import {
  firstDisplayMs,
  measureRoutes,
  routeFiles,
  violations,
  type Manifest,
} from './perf-budget';

vi.mock('./supabase', () => ({ supabase: {} }));
const { router } = await import('./router');

const manifest: Manifest = {
  'index.html': {
    file: 'assets/index.js',
    isEntry: true,
    imports: ['_react.js'],
    css: ['assets/index.css'],
  },
  '_react.js': { file: 'assets/react.js' },
  'src/screens/Map.tsx': { file: 'assets/Map.js', imports: ['_react.js', '_geo.js'] },
  '_geo.js': { file: 'assets/geo.js' },
};
const sizes: Record<string, number> = {
  'index.html': 1000,
  'assets/index.js': 100_000,
  'assets/index.css': 10_000,
  'assets/react.js': 60_000,
  'assets/Map.js': 20_000,
  'assets/geo.js': 5_000,
};
const gzipSize = (file: string) => sizes[file] ?? NaN;
const budget: PerformanceBudget = {
  firstDisplayMs: 1000,
  network: { downKbps: 8000, rttMs: 100, connectRoundTrips: 2 },
  routes: {
    '/': { screens: ['src/screens/Home.tsx'], maxGzipKb: 180 },
    '/carte': { screens: ['src/screens/Map.tsx'], maxGzipKb: 180 },
  },
};

describe('budgets de performance du client (#1479)', () => {
  it('un écran absent du manifeste est dans le script d’entrée : rien de plus à charger', () => {
    const { files, lazy } = routeFiles(manifest, 'index.html', ['src/screens/Home.tsx']);
    expect(files.sort()).toEqual(['assets/index.css', 'assets/index.js', 'assets/react.js']);
    expect(lazy).toBe(false);
  });

  it('un écran à la demande ajoute son morceau et les siens, chaque fichier une seule fois', () => {
    const { files, lazy } = routeFiles(manifest, 'index.html', ['src/screens/Map.tsx']);
    expect(files.sort()).toEqual([
      'assets/Map.js',
      'assets/geo.js',
      'assets/index.css',
      'assets/index.js',
      'assets/react.js',
    ]);
    expect(lazy).toBe(true);
  });

  it('le premier affichage compte les allers-retours puis le transfert, un aller-retour de plus pour un écran à la demande', () => {
    // (2 + 2) allers-retours de 100 ms, puis 100 000 octets à 8 000 kbit/s = 100 ms.
    expect(firstDisplayMs(budget.network, 100_000, false)).toBe(500);
    expect(firstDisplayMs(budget.network, 100_000, true)).toBe(600);
  });

  it('mesure chaque route et rapporte un dépassement de taille puis de temps', () => {
    const measures = measureRoutes(budget, manifest, gzipSize);
    expect(measures.map((m) => [m.route, m.gzipBytes])).toEqual([
      ['/', 171_000],
      ['/carte', 196_000],
    ]);
    expect(violations(budget, measures)).toEqual(['/carte : 196.0 ko gzip, budget 180 ko']);
    const slow = { ...budget, network: { ...budget.network, downKbps: 1000 } };
    expect(violations(slow, measureRoutes(slow, manifest, gzipSize))).toEqual([
      '/ : premier affichage 1768 ms en 4G simulée, budget 1000 ms',
      '/carte : 196.0 ko gzip, budget 180 ko',
      '/carte : premier affichage 2068 ms en 4G simulée, budget 1000 ms',
    ]);
  });

  it('chaque adresse du routeur a son budget, et chaque budget son adresse et ses écrans', () => {
    const routes = Object.keys(router.routesByPath).filter((path) => path !== '/*');
    expect(Object.keys(PERFORMANCE_BUDGET.routes).sort()).toEqual([...routes].sort());
    for (const { screens } of Object.values(PERFORMANCE_BUDGET.routes))
      for (const screen of screens) expect(existsSync(resolve(__dirname, '..', screen))).toBe(true);
  });
});
