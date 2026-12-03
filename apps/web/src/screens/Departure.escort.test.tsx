// @vitest-environment jsdom
import { INITIAL_CONFIG, type GameConfig } from '@oikos/config';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ShipRow } from '../fleet';
import { HouseProvider } from '../house';
import fr from '../locales/fr.json';
import { parseShipRules, type ShipRules } from '../ship-rules';

// Escorte au départ (#740, #1152) : un caboteur à quai à Kallistè, les routes et les classes de la configuration
// initiale (galère : provisions 7 vers Elaia, droit de port nul, six dixièmes du risque retirés).
const sent = vi.hoisted(() => ({
  calls: [] as { input: unknown; key: string }[],
  answers: [] as unknown[],
}));
vi.mock('../data', () => ({
  useRows: (view: string) => ({
    rows:
      view === 'my_graces' ? [] : [{ city_id: 'k', good_id: 'wheat', quantity: 100, reserved: 0 }],
    failed: false,
    reload: () => Promise.resolve(null),
  }),
}));
vi.mock('../api', () => ({
  departVoyage: (input: unknown, _token: string, key: string) => {
    sent.calls.push({ input, key });
    return Promise.resolve(sent.answers.shift());
  },
}));
const { Departure } = await import('./Departure');

const SLUGS = new Map(Object.entries({ k: 'kalliste', e: 'elaia', a: 'ampelos', h: 'halos' }));
const base = parseShipRules({ ships: (INITIAL_CONFIG as GameConfig).ships }) as ShipRules;
/** Kallistè–Elaia à 2,5 % de risque, les autres routes sans risque. */
const RULES: ShipRules = {
  ...base,
  routes: base.routes.map((route) =>
    route.cities.includes('elaia') && route.cities.includes('kalliste')
      ? { ...route, lossRiskBps: 250, stormLossRiskBps: 0 }
      : { ...route, lossRiskBps: 0, stormLossRiskBps: 0 },
  ),
};
const ship = (id: string, class_id: string, docked_city_id: string | null = 'k'): ShipRow => ({
  id,
  class_id,
  docked_city_id,
  laid_up_at: null,
});
const done = vi.fn((_notice: unknown) => Promise.resolve());

let shipNumber = 0;
async function mount(options: { rules?: ShipRules; lead?: string; fleet?: ShipRow[] } = {}) {
  shipNumber += 1;
  const lead = { ...ship(`s${shipNumber}`, options.lead ?? 'coaster'), docked_city_id: 'k' };
  const instance = i18next.createInstance();
  await instance.use(initReactI18next).init({
    resources: { fr: { translation: fr } },
    lng: 'fr',
    interpolation: { escapeValue: false },
  });
  const house = { id: 'h1', name: 'Test', cityId: 'k', accessToken: 't', cityName: 'Kallistè' };
  const names = { k: 'Kallistè', e: 'Elaia', a: 'Ampélos', h: 'Halos' };
  render(
    <I18nextProvider i18n={instance}>
      <HouseProvider value={{ ...house, cityNames: names, citizenshipStatus: 'metic' }}>
        <Departure
          ship={lead}
          shipName="Caboteur"
          rules={options.rules ?? RULES}
          slugs={SLUGS}
          voyageCounts={new Map()}
          onDone={done}
          {...(options.fleet && {
            fleet: [lead, ...options.fleet],
            nameOf: (row: ShipRow) => `Galère ${row.id}`,
          })}
        />
      </HouseProvider>
    </I18nextProvider>,
  );
  return lead.id;
}
const next = () => fireEvent.click(screen.getByRole('button', { name: fr.departure.next }));
const ok = {
  ok: true,
  replayed: false,
  data: { toCityId: 'e', arrivesAt: '2026-11-16T16:00:00Z', costOboles: 29, lossRiskBps: 100 },
};
beforeEach(() => {
  sent.calls = [];
  sent.answers = [];
  done.mockClear();
  window.sessionStorage.clear();
});
afterEach(cleanup);

describe('escorte au départ (#1152)', () => {
  it('propose les galères à quai et armées ici, et part avec celle choisie, au coût et au risque du convoi', async () => {
    sent.answers.push({
      ...ok,
      data: { ...ok.data, escorts: [{ voyageId: 'v2', shipId: 'g1' }] },
    });
    const fleet = [
      ship('g1', 'galley'),
      ship('g2', 'galley', 'e'),
      { ...ship('g3', 'galley'), laid_up_at: '2026-11-15T00:00:00Z' },
      ship('c2', 'coaster'),
    ];
    const lead = await mount({ fleet });
    // Sans escorte : 22 oboles vers Elaia, 2,5 % de risque.
    fireEvent.click(screen.getByLabelText(/Elaia/));
    expect(screen.getByText(/^Risque de perdre la cargaison en mer\s: 2,5\s?%\./)).toBeTruthy();
    next();
    // Une seule galère proposée : les autres sont ailleurs, désarmée, ou portent une cargaison.
    const offered = screen.getAllByRole('checkbox');
    expect(offered).toHaveLength(1);
    const galley = screen.getByRole('checkbox', { name: /Galère g1 — retire 60\s?% du risque/ });
    fireEvent.click(galley);
    expect((galley as HTMLInputElement).checked).toBe(true);
    next();
    expect(screen.getByText(/^Escorte\s: Galère g1\.$/)).toBeTruthy();
    // Provisions 4 + 7, droit de port 18 + 0 ; risque ⌈250 × 4 000 ÷ 10 000⌉ = 100.
    expect(
      screen.getByText(/Coût du départ\s: 4 drachmes 5 oboles \(provisions 1 drachme 5 oboles/),
    ).toBeTruthy();
    expect(
      screen.getByText(
        /^Risque de perdre la cargaison en mer\s: 1\s?% avec l'escorte \(2,5\s?% sans elle\)/,
      ),
    ).toBeTruthy();
    fireEvent.click(
      screen.getByRole('button', { name: 'Partir vers Elaia — 4 drachmes 5 oboles' }),
    );
    await waitFor(() => expect(done).toHaveBeenCalled());
    expect(sent.calls[0]?.input).toEqual({
      shipId: lead,
      fromCityId: 'k',
      toCityId: 'e',
      cargo: [],
      escortShipIds: ['g1'],
      expectedCostOboles: 29,
    });
    expect((done.mock.calls[0]?.[0] as { text: string }).text).toMatch(/1 galère l'escorte\./);
  });

  it('une galère décochée ne part pas : la demande est celle d’un navire seul', async () => {
    sent.answers.push({ ...ok, data: { ...ok.data, costOboles: 22, lossRiskBps: 250 } });
    await mount({ fleet: [ship('g1', 'galley')] });
    fireEvent.click(screen.getByLabelText(/Elaia/));
    next();
    const galley = screen.getByRole('checkbox', { name: /Galère g1/ });
    fireEvent.click(galley);
    fireEvent.click(galley);
    next();
    expect(screen.queryByText(/Escorte\s:/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Partir vers Elaia/ }));
    await waitFor(() => expect(done).toHaveBeenCalled());
    expect(sent.calls[0]?.input).not.toHaveProperty('escortShipIds');
    expect(sent.calls[0]?.input).toMatchObject({ expectedCostOboles: 22 });
  });

  it('le risque annoncé compte la réduction de la classe du navire lui-même, comme l’API (#1152)', async () => {
    const guarded: ShipRules = {
      ...RULES,
      classes: RULES.classes.map((row) =>
        row.id === 'coaster' ? { ...row, lossRiskReductionBps: 5_000 } : row,
      ),
    };
    await mount({ rules: guarded });
    fireEvent.click(screen.getByLabelText(/Elaia/));
    // ⌈250 × 5 000 ÷ 10 000⌉ = 125 : 1,25 %, et non 2,5 %.
    expect(screen.getByText(/^Risque de perdre la cargaison en mer\s: 1,25\s?%\./)).toBeTruthy();
    // Sans galère à quai, rien n'est proposé.
    next();
    expect(screen.queryByRole('checkbox')).toBeNull();
  });

  it('une galère ne se fait pas escorter : rien à protéger, aucune escorte proposée', async () => {
    await mount({ lead: 'galley', fleet: [ship('g1', 'galley')] });
    fireEvent.click(screen.getByLabelText(/Elaia/));
    next();
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByText(fr.departure.escort.legend)).toBeNull();
  });
});
