// @vitest-environment jsdom
import type { SimulationReport } from '@oikos/contracts';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeAll, expect, it } from 'vitest';
import { initI18n } from '../i18n';
import { SimulationReportView } from './SimulationReport';

const REPORT: SimulationReport = {
  seed: 'banc-equilibrage-281',
  days: 30,
  unsimulated: ['clock.dayLengthSeconds'],
  reference: {
    'inflation/athenes': 250,
    'supply/world': 20000,
    'flow/world/faucet_rewards': 500,
    'flow/world/sink_upkeep': -300,
    'coverage/athenes/poor': 9000,
    'population/athenes': 50,
    'margin/world/bake': 12,
    'gini/world/first': 3000,
    'gini/world/last': 4100,
  },
  candidate: {
    'inflation/athenes': 400,
    'supply/world': 21000,
    'flow/world/faucet_rewards': 500,
    'flow/world/sink_upkeep': -450,
    'coverage/athenes/poor': null,
    'population/athenes': 50,
    'margin/world/bake': 9,
    'gini/world/first': 3000,
    'gini/world/last': 4300,
  },
  deltas: {
    'inflation/athenes': 150,
    'supply/world': 1000,
    'flow/world/faucet_rewards': 0,
    'flow/world/sink_upkeep': -150,
    'margin/world/bake': -3,
    'gini/world/last': 200,
  },
  deltaPercents: { 'supply/world': 5, 'flow/world/sink_upkeep': 50, 'margin/world/bake': -25 },
};

let i18n: Awaited<ReturnType<typeof initI18n>>;
beforeAll(async () => {
  i18n = await initI18n('fr');
});
afterEach(async () => {
  cleanup();
  await i18n.changeLanguage('fr');
});
const plain = (text: string | null) =>
  (text ?? '').replace(/[\u202f\u00a0]/g, ' ').replace(/\u2212/g, '-');
const tableRows = (name: string) =>
  within(screen.getByRole('table', { name, hidden: true }))
    .getAllByRole('row', { hidden: true })
    .slice(1)
    .map((row) => Array.from(row.children, (cell) => plain(cell.textContent)));

it('montre un groupe par famille d’indicateurs, chacun avec son graphique et son tableau', () => {
  render(<SimulationReportView report={REPORT} />);
  const titles = screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
  expect(titles).toEqual([
    'Inflation',
    'Masse monétaire',
    'Robinets et puits',
    'Couverture des besoins vitaux',
    'Population',
    'Marges par filière',
    'Inégalité des fortunes (Gini)',
  ]);
  // Chaque graphique est une image au résumé qui renvoie au tableau, et chaque groupe a son tableau.
  expect(screen.getAllByRole('img')).toHaveLength(7);
  expect(screen.getAllByRole('table', { hidden: true })).toHaveLength(7);
  expect(
    screen.getByRole('img', {
      name: /Graphique, Masse monétaire : 1 indicateur, référence et candidate/,
    }),
  ).toBeTruthy();
});

it('écrit chaque chiffre dans son unité, avec l’écart de la candidate à la référence', () => {
  render(<SimulationReportView report={REPORT} />);
  expect(tableRows('Inflation')).toEqual([['athenes', '2,5 %', '4 %', '+1,5 %', 'n/d']]);
  expect(tableRows('Masse monétaire')).toEqual([['Monde', '20 000', '21 000', '+1 000', '+5 %']]);
  expect(tableRows('Marges par filière')).toEqual([['Monde · bake', '12', '9', '-3', '-25 %']]);
  // Une valeur absente d’un côté reste « n/d », jamais zéro ; le Gini se lit de 0 à 1.
  expect(tableRows('Couverture des besoins vitaux')).toEqual([
    ['athenes · poor', '90 %', 'n/d', 'n/d', 'n/d'],
  ]);
  expect(tableRows('Inégalité des fortunes (Gini)')).toEqual([
    ['Monde · premier jour', '0,300', '0,300', 'n/d', 'n/d'],
    ['Monde · dernier jour', '0,410', '0,430', '+0,020', 'n/d'],
  ]);
});

it('nomme les robinets et les puits par leur libellé, et rend un écart nul sans signe', () => {
  render(<SimulationReportView report={REPORT} />);
  const flow = tableRows('Robinets et puits');
  expect(flow.map((row) => row[0])).toEqual([
    expect.stringContaining('Récompenses de quêtes et de Jeux'),
    expect.stringContaining('Monde · '),
  ]);
  expect(flow[0]?.slice(1)).toEqual(['500', '500', '0', 'n/d']);
});

it('dit les champs non simulés, et se lit en anglais ; le tableau se déplie au clavier', async () => {
  render(<SimulationReportView report={REPORT} />);
  expect(screen.getByText('Champs de la candidate non simulés')).toBeTruthy();
  expect(screen.getByText('clock.dayLengthSeconds')).toBeTruthy();
  const summary = screen.getAllByText(/^Valeurs du tableau/)[0] as HTMLElement;
  fireEvent.click(summary);
  expect((summary.closest('details') as HTMLDetailsElement).open).toBe(true);
  await i18n.changeLanguage('en');
  expect(screen.getByText('Candidate fields that are not simulated')).toBeTruthy();
  expect(tableRows('Money supply')).toEqual([['World', '20,000', '21,000', '+1,000', '+5%']]);
});

it('dit qu’un rapport sans indicateur est vide', () => {
  render(
    <SimulationReportView
      report={{
        ...REPORT,
        unsimulated: [],
        reference: {},
        candidate: {},
        deltas: {},
        deltaPercents: {},
      }}
    />,
  );
  expect(screen.getByText('Ce rapport ne contient aucun indicateur.')).toBeTruthy();
});
