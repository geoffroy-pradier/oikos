// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { initI18n } from '../i18n';
import { Simulator } from './Simulator';

const api = vi.hoisted(() => ({ adminGet: vi.fn() }));
vi.mock('../api', () => api);
const { adminGet } = api;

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
