// @vitest-environment jsdom
import type { SimulationReport } from '@oikos/contracts';
import { cleanup, render, screen } from '@testing-library/react';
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
it('montre un groupe par famille d’indicateurs, chacun avec son graphique', () => {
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
  // Chaque graphique est une image au résumé.
  expect(screen.getAllByRole('img')).toHaveLength(7);
  expect(
    screen.getByRole('img', {
      name: /Graphique, Masse monétaire : 1 indicateur, référence et candidate/,
    }),
  ).toBeTruthy();
});

it('écrit les valeurs de chaque ligne dans son unité, et « n/d » quand un côté manque', () => {
  render(<SimulationReportView report={REPORT} />);
  const text = (name: RegExp) => plain(screen.getByRole('img', { name }).textContent);
  expect(text(/Inflation/)).toContain('athenes2,5 % → 4 %');
  expect(text(/Masse monétaire/)).toContain('Monde20 000 → 21 000');
  expect(text(/Couverture/)).toContain('athenes · poor90 % → n/d');
  // Le Gini se lit de 0 à 1 ; les robinets et les puits ont leur libellé.
  expect(text(/Gini/)).toContain('Monde · dernier jour0,410 → 0,430');
  expect(text(/Robinets et puits/)).toContain('Récompenses de quêtes et de Jeux');
});

it('dessine la barre de chaque côté sur la même échelle, la candidate au-delà de la référence', () => {
  render(<SimulationReportView report={REPORT} />);
  const chart = screen.getByRole('img', { name: /Masse monétaire/ });
  const bars = Array.from(chart.querySelectorAll<HTMLElement>('span.rounded-full')).map(
    (bar) => bar.style.width,
  );
  expect(bars).toEqual(['95.2381%', '100%']);
});

it('dit les champs non simulés, et se lit en anglais', async () => {
  render(<SimulationReportView report={REPORT} />);
  expect(screen.getByText('Champs de la candidate non simulés')).toBeTruthy();
  expect(screen.getByText('clock.dayLengthSeconds')).toBeTruthy();
  await i18n.changeLanguage('en');
  expect(screen.getByText('Candidate fields that are not simulated')).toBeTruthy();
  expect(plain(screen.getByRole('img', { name: /Money supply/ }).textContent)).toContain(
    'World20,000 → 21,000',
  );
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
