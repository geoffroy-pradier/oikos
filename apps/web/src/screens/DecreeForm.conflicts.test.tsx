// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HouseProvider } from '../house';
import en from '../locales/en.json';
import fr from '../locales/fr.json';

// Décrets de conflit de l'archonte (#743) : lectures simulées, commande espionnée.
const state = vi.hoisted(() => ({ views: {} as Record<string, unknown[] | null> }));
const api = vi.hoisted(() => ({ cityCommand: vi.fn() }));
vi.mock('../api', () => ({ cityCommand: api.cityCommand }));
vi.mock('../data', () => ({
  useRows: (view: string) => {
    const rows = view in state.views ? (state.views[view] ?? null) : [];
    return { rows, failed: rows === null, reload: () => Promise.resolve(rows) };
  },
}));
const { DecreeForm } = await import('./DecreeForm');

const model = (name: string, bounds: object) => ({
  model: name,
  bounds,
  voting_days: 2,
  quorum_bps: 2000,
  max_open_per_city: 3,
  spending_cap_share_bps: 2500,
});
const rules = [
  model('conflict_declare', {
    kinds: ['embargo', 'blockade'],
    days: 5,
    embargoSurchargeBps: 2500,
    privateeringDelayBps: 5000,
  }),
];
const archon = {
  house_id: 'h1',
  office: 'archon',
  ends_at: '2099-01-01T00:00:00Z',
  in_office: true,
};
const L1 = '0190aaaa-0000-7000-8000-000000000001';
const C1 = '0190dddd-0000-7000-8000-000000000001';
const C2 = '0190dddd-0000-7000-8000-000000000002';
async function show(lng: 'fr' | 'en' = 'fr') {
  const instance = i18next.createInstance();
  await instance.use(initReactI18next).init({
    resources: { fr: { translation: fr }, en: { translation: en } },
    lng,
    interpolation: { escapeValue: false },
  });
  const house = { id: 'h1', name: 'Test', cityId: C1, accessToken: 't', cityName: 'Kallistè' };
  render(
    <I18nextProvider i18n={instance}>
      <HouseProvider
        value={{
          ...house,
          cityNames: { [C1]: 'Kallistè', [C2]: 'Thalassa' },
          citizenshipStatus: 'citizen',
        }}
      >
        <DecreeForm onDone={() => Promise.resolve()} />
      </HouseProvider>
    </I18nextProvider>,
  );
  const button = screen.queryByRole('button', { name: (lng === 'en' ? en : fr).decreeForm.open });
  if (button) fireEvent.click(button);
}
const next = () => screen.getByRole('button', { name: fr.stepper.next });
const pick = (name: string) => {
  fireEvent.click(screen.getByRole('radio', { name }));
  fireEvent.click(next());
};
const submit = async () => {
  fireEvent.click(next());
  fireEvent.click(screen.getByRole('button', { name: fr.decreeForm.submit }));
  await waitFor(() => expect(api.cityCommand).toHaveBeenCalled());
  return api.cityCommand.mock.calls[0]?.[1];
};
beforeEach(() => {
  api.cityCommand.mockReset();
  api.cityCommand.mockResolvedValue({ ok: true, data: {}, replayed: false });
  state.views = {
    decree_rules: rules,
    offices: [archon],
    leagues: [{ id: L1, name: 'Mer commune', dissolved_at: null }],
  };
});
afterEach(cleanup);

describe('décrets de conflit de l’archonte (#743)', () => {
  it('déclarer : bornes annoncées, genres ouverts seuls, cité visée, récapitulatif puis commande', async () => {
    await show();
    pick(fr.decreeForm.models.conflict_declare);
    expect(screen.getByText(/Le conflit dure 5 jours de jeu/)).toBeTruthy();
    expect(screen.queryByRole('radio', { name: 'Guerre de course' })).toBeNull();
    expect(next().hasAttribute('disabled')).toBe(true);
    fireEvent.click(screen.getByRole('radio', { name: 'Embargo' }));
    fireEvent.click(screen.getByRole('radio', { name: 'Cité de Thalassa' }));
    expect(screen.queryByRole('radio', { name: 'Cité de Kallistè' })).toBeNull();
    fireEvent.click(next());
    expect(screen.getByText('Thalassa', { selector: 'dd' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: fr.decreeForm.submit }));
    await waitFor(() => expect(api.cityCommand).toHaveBeenCalled());
    expect(api.cityCommand.mock.calls[0]?.[1]).toEqual({
      model: 'conflict_declare',
      params: { kind: 'embargo', targetCityId: C2 },
    });
  });

  it('déclarer à une ligue : la cible part en targetLeagueId', async () => {
    await show();
    pick(fr.decreeForm.models.conflict_declare);
    fireEvent.click(screen.getByRole('radio', { name: 'Blocus' }));
    fireEvent.click(screen.getByRole('radio', { name: 'Ligue « Mer commune »' }));
    expect(await submit()).toEqual({
      model: 'conflict_declare',
      params: { kind: 'blockade', targetLeagueId: L1 },
    });
  });

  it('lecture des ligues en échec annoncée ; en anglais, sans mot français', async () => {
    state.views['leagues'] = null;
    await show();
    expect(screen.getByRole('button', { name: fr.app.retry })).toBeTruthy();
    cleanup();
    state.views['leagues'] = [];
    await show('en');
    expect(screen.getByRole('radio', { name: en.decreeForm.models.conflict_declare })).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/Déclarer|conflit/);
  });
});
