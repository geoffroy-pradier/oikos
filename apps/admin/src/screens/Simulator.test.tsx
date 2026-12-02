// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { initI18n } from '../i18n';
import { Simulator } from './Simulator';

const api = vi.hoisted(() => ({ adminGet: vi.fn(), adminCommand: vi.fn() }));
vi.mock('../api', () => api);
const { adminGet, adminCommand } = api;

const V1 = '11111111-0000-4000-8000-000000000001';
const V2 = '22222222-0000-4000-8000-000000000002';
const VERSIONS = {
  activeVersionId: V1,
  versions: [
    { id: V1, number: 1, note: '' },
    { id: V2, number: 2, note: 'baisse des taxes' },
  ],
};
const row = (id: string, state: string, versionId: string | null, extra = {}) => ({
  id: `aaaaaaaa-0000-4000-8000-00000000000${id}`,
  state,
  requestedBy: 'bbbbbbbb-0000-4000-8000-00000000000b',
  versionId,
  days: 30,
  seed: 'banc-equilibrage-281',
  createdAt: '2026-12-01T10:00:00Z',
  startedAt: null,
  finishedAt: null,
  error: null,
  ...extra,
});
const SIMULATIONS = [
  row('3', 'queued', V2),
  row('2', 'failed', V2, {
    finishedAt: '2026-12-01T09:30:00Z',
    error: 'SIMULATOR_DATABASE_URL is not set',
  }),
  row('1', 'done', V1, { finishedAt: '2026-12-01T09:00:00Z' }),
];
const serve = (simulations = SIMULATIONS) =>
  adminGet.mockImplementation((path: string) =>
    Promise.resolve({
      ok: true,
      data: path === 'simulations' ? { simulations } : VERSIONS,
    }),
  );
const rows = () =>
  screen
    .getAllByRole('row')
    .slice(1)
    .map((tr) => Array.from(tr.children, (cell) => cell.textContent).slice(0, 3));

let i18n: Awaited<ReturnType<typeof initI18n>>;
beforeAll(async () => {
  i18n = await initI18n('fr');
});
beforeEach(() => {
  adminGet.mockReset();
  adminCommand.mockReset();
});
afterEach(async () => {
  vi.useRealTimers();
  cleanup();
  await i18n.changeLanguage('fr');
});

it('liste les simulations avec leur version, leur état et leur erreur ; le filtre garde celles d’une version', async () => {
  serve();
  render(<Simulator accessToken="token" />);
  await screen.findByRole('table', {
    name: '3 simulations, de la plus récente à la plus ancienne',
  });
  expect(rows()).toEqual([
    ['Version 2', 'En attente', '30'],
    ['Version 2', 'En échecSIMULATOR_DATABASE_URL is not set', '30'],
    ['Version 1', 'Terminée', '30'],
  ]);
  expect(screen.getByText('SIMULATOR_DATABASE_URL is not set')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Filtrer par version'), { target: { value: V1 } });
  expect(rows()).toEqual([['Version 1', 'Terminée', '30']]);
  expect(
    screen.getByRole('table', { name: '1 simulation, de la plus récente à la plus ancienne' }),
  ).toBeTruthy();
});

it('arrive filtrée sur la version d’un lien, et dit le filtre au parent', async () => {
  serve();
  const onVersionFilter = vi.fn();
  render(<Simulator accessToken="token" versionId={V1} onVersionFilter={onVersionFilter} />);
  await screen.findByRole('table');
  expect(rows()).toEqual([['Version 1', 'Terminée', '30']]);
  fireEvent.change(screen.getByLabelText('Filtrer par version'), { target: { value: 'all' } });
  expect(onVersionFilter).toHaveBeenCalledWith(null);
  expect(rows()).toHaveLength(3);
});

it('lance une simulation de la version choisie ; la même demande renvoyée garde sa clé', async () => {
  serve([]);
  adminCommand.mockResolvedValueOnce({ ok: false, code: 'INTERNAL' });
  adminCommand.mockResolvedValueOnce({
    ok: true,
    data: { simulationId: 'x', unsimulated: ['a', 'b'] },
  });
  render(<Simulator accessToken="token" />);
  expect(await screen.findByText('Aucune simulation demandée.')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Lancer une simulation' }));
  const sheet = await screen.findByRole('dialog');
  // La version en vigueur est proposée d’abord ; on prend la 2.
  const version = within(sheet).getByLabelText('Version candidate') as HTMLSelectElement;
  expect(version.value).toBe(V1);
  fireEvent.change(version, { target: { value: V2 } });
  fireEvent.change(within(sheet).getByLabelText(/Jours mesurés/), { target: { value: '10' } });
  fireEvent.change(within(sheet).getByLabelText(/Graine/), {
    target: { value: ' graine-de-seize-car ' },
  });
  fireEvent.click(within(sheet).getByRole('button', { name: 'Lancer' }));
  expect(await within(sheet).findByText(/L'action n'a pas abouti/)).toBeTruthy();
  fireEvent.click(within(sheet).getByRole('button', { name: 'Lancer' }));
  await waitFor(() => expect(adminCommand).toHaveBeenCalledTimes(2));
  const calls = adminCommand.mock.calls as [string, unknown, string, string][];
  const [first, second] = [calls[0], calls[1]];
  if (!first || !second) throw new Error('deux appels attendus');
  expect(first.slice(0, 3)).toEqual([
    'admin.requestSimulation',
    { candidate: { versionId: V2 }, days: 10, seed: 'graine-de-seize-car' },
    'token',
  ]);
  expect(second[3]).toBe(first[3]);
  expect(await screen.findByText(/2 champs de la candidate ne sont pas simulés/)).toBeTruthy();
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('refuse à l’écran des jours ou une graine hors bornes, sans appeler l’API', async () => {
  serve([]);
  render(<Simulator accessToken="token" />);
  await screen.findByText('Aucune simulation demandée.');
  fireEvent.click(screen.getByRole('button', { name: 'Lancer une simulation' }));
  const sheet = await screen.findByRole('dialog');
  fireEvent.change(within(sheet).getByLabelText(/Jours mesurés/), { target: { value: '1' } });
  fireEvent.click(within(sheet).getByRole('button', { name: 'Lancer' }));
  expect(await within(sheet).findByText(/nombre entier de jours, de 2 à 30/)).toBeTruthy();
  fireEvent.change(within(sheet).getByLabelText(/Jours mesurés/), { target: { value: '30' } });
  fireEvent.change(within(sheet).getByLabelText(/Graine/), { target: { value: 'courte' } });
  fireEvent.click(within(sheet).getByRole('button', { name: 'Lancer' }));
  expect(await within(sheet).findByText(/compte de 16 à 128 caractères/)).toBeTruthy();
  expect(adminCommand).not.toHaveBeenCalled();
});

it('dit le refus de l’API en laissant la feuille ouverte (simulation déjà en cours, candidate refusée)', async () => {
  serve([]);
  adminCommand.mockResolvedValueOnce({ ok: false, code: 'SIMULATION_BUSY' });
  adminCommand.mockResolvedValueOnce({
    ok: false,
    code: 'CANDIDATE_INVALID',
    fields: ['clock: refusée'],
  });
  render(<Simulator accessToken="token" />);
  await screen.findByText('Aucune simulation demandée.');
  fireEvent.click(screen.getByRole('button', { name: 'Lancer une simulation' }));
  const sheet = await screen.findByRole('dialog');
  fireEvent.click(within(sheet).getByRole('button', { name: 'Lancer' }));
  expect(await within(sheet).findByText(/une seule à la fois/)).toBeTruthy();
  // Le bouton, inactif pendant l'envoi, reprend le foyer : le clavier ne le perd pas.
  await waitFor(() =>
    expect(document.activeElement).toBe(within(sheet).getByRole('button', { name: 'Lancer' })),
  );
  fireEvent.click(within(sheet).getByRole('button', { name: 'Lancer' }));
  expect(
    await within(sheet).findByText(/refusée avant toute simulation : clock: refusée/),
  ).toBeTruthy();
});

it('relit la liste tant qu’une simulation attend ou tourne, puis s’arrête', async () => {
  vi.useFakeTimers();
  serve([row('1', 'running', V1)]);
  render(<Simulator accessToken="token" />);
  await act(() => vi.advanceTimersByTimeAsync(0));
  const reads = () => adminGet.mock.calls.filter(([path]) => path === 'simulations').length;
  expect(reads()).toBe(1);
  await act(() => vi.advanceTimersByTimeAsync(5000));
  expect(reads()).toBe(2);
  serve([row('1', 'done', V1, { finishedAt: '2026-12-01T09:00:00Z' })]);
  await act(() => vi.advanceTimersByTimeAsync(5000));
  expect(rows()[0]?.[1]).toBe('Terminée');
  await act(() => vi.advanceTimersByTimeAsync(20000));
  expect(reads()).toBe(3);
});

it('se lit en anglais', async () => {
  serve();
  render(<Simulator accessToken="token" />);
  await screen.findByRole('table');
  await i18n.changeLanguage('en');
  expect(screen.getByRole('heading', { name: 'Simulator', level: 1 })).toBeTruthy();
  expect(rows()[2]).toEqual(['Version 1', 'Done', '30']);
});

const REPORT = {
  seed: 'banc-equilibrage-281',
  days: 30,
  unsimulated: [],
  reference: { 'supply/world': 20000 },
  candidate: { 'supply/world': 21000 },
  deltas: { 'supply/world': 1000 },
  deltaPercents: { 'supply/world': 5 },
};
const serveDetail = (detail: Record<string, unknown>) =>
  adminGet.mockImplementation((path: string) =>
    Promise.resolve({
      ok: true,
      data:
        path === 'simulations'
          ? { simulations: SIMULATIONS }
          : path === 'config/versions'
            ? VERSIONS
            : detail,
    }),
  );

it('ouvre le rapport d’une simulation terminée, foyer sur son titre ; « Retour » rend le foyer à son bouton', async () => {
  serveDetail({ ...SIMULATIONS[2], report: REPORT });
  render(<Simulator accessToken="token" />);
  await screen.findByRole('table');
  // Seule une simulation terminée a un rapport à ouvrir.
  expect(screen.getAllByRole('button', { name: /Ouvrir le rapport/ })).toHaveLength(1);
  const open = screen.getByRole('button', { name: 'Ouvrir le rapport de Version 1' });
  fireEvent.click(open);
  const heading = await screen.findByRole('heading', { name: 'Rapport de Version 1', level: 2 });
  expect(adminGet).toHaveBeenCalledWith(`simulations/${SIMULATIONS[2]?.id}`, 'token');
  expect(document.activeElement).toBe(heading);
  expect(await screen.findByRole('heading', { name: 'Masse monétaire', level: 3 })).toBeTruthy();
  expect(screen.queryByRole('table', { name: /simulations, de la plus récente/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Retour aux simulations' }));
  expect((await screen.findAllByRole('table'))[0]).toBeTruthy();
  expect(document.activeElement).toBe(
    screen.getByRole('button', { name: 'Ouvrir le rapport de Version 1' }),
  );
});

it('dit une simulation qui tourne, la relit, puis montre son rapport', async () => {
  vi.useFakeTimers();
  serveDetail({ ...SIMULATIONS[2], state: 'running', report: null });
  render(<Simulator accessToken="token" />);
  await act(() => vi.advanceTimersByTimeAsync(0));
  fireEvent.click(screen.getByRole('button', { name: 'Ouvrir le rapport de Version 1' }));
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(screen.getByText(/Le moteur joue la simulation/)).toBeTruthy();
  serveDetail({ ...SIMULATIONS[2], report: REPORT });
  await act(() => vi.advanceTimersByTimeAsync(5000));
  expect(screen.queryByText(/Le moteur joue la simulation/)).toBeNull();
  expect(screen.getByRole('heading', { name: 'Masse monétaire', level: 3 })).toBeTruthy();
});

it('ne dessine pas un rapport que le schéma refuse, et le dit', async () => {
  serveDetail({ ...SIMULATIONS[2], report: { seed: 3 } });
  render(<Simulator accessToken="token" />);
  await screen.findByRole('table');
  fireEvent.click(screen.getByRole('button', { name: 'Ouvrir le rapport de Version 1' }));
  expect((await screen.findByRole('alert')).textContent).toBe(
    'Le rapport de cette simulation est illisible.',
  );
  expect(screen.queryByRole('heading', { level: 3 })).toBeNull();
});
