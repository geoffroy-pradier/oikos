import type { SimulationReport } from '@oikos/contracts';
import { expect, it } from 'vitest';
import { barScale, reportGroups, type IndicatorRow } from './simulation-report';

const report: SimulationReport = {
  seed: 'banc-equilibrage-281',
  days: 30,
  unsimulated: [],
  reference: {
    'inflation/athenes': 250,
    'supply/athenes': 9000,
    'supply/world': 20000,
    'flow/world/sink_upkeep': -300,
    'margin/world/bake': 12,
    'gini/world/last': 4100,
    'population/athenes': null,
  },
  candidate: {
    'inflation/athenes': 400,
    'supply/athenes': 9500,
    'supply/world': 21000,
    'flow/world/sink_upkeep': -450,
    'margin/world/bake': 9,
    'gini/world/last': 4300,
    'population/athenes': null,
  },
  deltas: { 'inflation/athenes': 150, 'supply/world': 1000, 'flow/world/sink_upkeep': -150 },
  deltaPercents: { 'supply/world': 5, 'flow/world/sink_upkeep': 50 },
};

it('range les indicateurs par groupe, dans l’ordre du banc, et laisse les groupes sans indicateur', () => {
  expect(reportGroups(report).map((entry) => entry.group)).toEqual([
    'inflation',
    'supply',
    'flow',
    'population',
    'margin',
    'gini',
  ]);
});

it('sépare portée et clé, et rend l’écart du banc, nul quand il manque', () => {
  const flow = reportGroups(report).find((entry) => entry.group === 'flow');
  expect(flow?.rows).toEqual([
    {
      name: 'world/sink_upkeep',
      scope: 'world',
      key: 'sink_upkeep',
      reference: -300,
      candidate: -450,
      delta: -150,
      deltaPercent: 50,
    },
  ]);
  const margin = reportGroups(report).find((entry) => entry.group === 'margin');
  expect(margin?.rows[0]).toMatchObject({ delta: null, deltaPercent: null });
});

it('ne dessine que le monde quand un groupe en a, et toutes les valeurs sinon ; une ligne vide n’a rien à dessiner', () => {
  const groups = reportGroups(report);
  const charted = (group: string) =>
    groups.find((entry) => entry.group === group)?.charted.map((row) => row.name);
  expect(charted('supply')).toEqual(['world']);
  expect(charted('inflation')).toEqual(['athenes']);
  expect(charted('population')).toEqual([]);
  expect(groups.find((entry) => entry.group === 'supply')?.rows.map((row) => row.name)).toEqual([
    'athenes',
    'world',
  ]);
});

const row = (reference: number | null, candidate: number | null): IndicatorRow => ({
  name: 'x',
  scope: 'x',
  key: '',
  reference,
  candidate,
  delta: null,
  deltaPercent: null,
});

it('met la ligne du zéro au bord pour des valeurs positives, et au milieu de l’étendue sinon', () => {
  const positive = barScale([row(50, 100)]);
  expect(positive.zero).toBe(0);
  expect(positive.bar(50)).toEqual({ left: 0, width: 50 });
  const mixed = barScale([row(-100, 100)]);
  expect(mixed.zero).toBe(50);
  expect(mixed.bar(-100)).toEqual({ left: 0, width: 50 });
  expect(mixed.bar(100)).toEqual({ left: 50, width: 50 });
});

it('ne divise jamais par zéro : tout à zéro ou aucune valeur donne des barres vides', () => {
  expect(barScale([row(0, 0)]).bar(0)).toEqual({ left: 0, width: 0 });
  expect(barScale([row(null, null)]).bar(0)).toEqual({ left: 0, width: 0 });
});
