// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HouseProvider } from '../house';
import en from '../locales/en.json';
import fr from '../locales/fr.json';

// Décrets de ligue de l'archonte (#743) : lectures simulées, commande espionnée.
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
  model('league_found', {}),
  model('league_join', {}),
  model('league_admit', { maxCities: 5 }),
  model('league_leave', {}),
  model('league_contribution', { minOboles: 100, maxOboles: 5000 }),
];
const archon = {
  house_id: 'h1',
  office: 'archon',
  ends_at: '2099-01-01T00:00:00Z',
  in_office: true,
};
const L1 = '0190aaaa-0000-7000-8000-000000000001';
const D1 = '0190bbbb-0000-7000-8000-000000000001';
const member = { league_id: L1, city_id: 'c1', joined_at: '2026-11-01T00:00:00Z', left_at: null };
const request = {
  id: D1,
  city_id: 'c2',
  params: { leagueId: L1 },
  proposed_at: '2026-11-20T00:00:00Z',
};
const open = { id: L1, name: 'Mer commune', dissolved_at: null };
async function show(lng: 'fr' | 'en' = 'fr') {
  const instance = i18next.createInstance();
  await instance.use(initReactI18next).init({
    resources: { fr: { translation: fr }, en: { translation: en } },
    lng,
    interpolation: { escapeValue: false },
  });
  const house = { id: 'h1', name: 'Test', cityId: 'c1', accessToken: 't', cityName: 'Kallistè' };
  render(
    <I18nextProvider i18n={instance}>
      <HouseProvider
        value={{
          ...house,
          cityNames: { c1: 'Kallistè', c2: 'Thalassa' },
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
const sent = () => api.cityCommand.mock.calls[0]?.slice(0, 2);
beforeEach(() => {
  api.cityCommand.mockReset();
  api.cityCommand.mockResolvedValue({ ok: true, data: {}, replayed: false });
  state.views = {
    decree_rules: rules,
    offices: [archon],
    leagues: [open],
    league_members: [member],
    decrees: [request],
  };
});
afterEach(cleanup);

describe('décrets de ligue de l’archonte (#743)', () => {
  it('fonder : nom de la forme d’un nom de maison, refusé sinon, récapitulatif puis commande', async () => {
    await show();
    pick(fr.decreeForm.models.league_found);
    fireEvent.change(screen.getByLabelText(fr.decreeForm.leagueName), { target: { value: 'x' } });
    expect(screen.getByText(fr.decreeForm.badName)).toBeTruthy();
    expect(next().hasAttribute('disabled')).toBe(true);
    fireEvent.change(screen.getByLabelText(fr.decreeForm.leagueName), {
      target: { value: 'Mer commune' },
    });
    fireEvent.click(next());
    expect(screen.getByText('Mer commune', { selector: 'dd' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: fr.decreeForm.submit }));
    await waitFor(() => expect(api.cityCommand).toHaveBeenCalled());
    expect(sent()).toEqual([
      'city.proposeDecree',
      { model: 'league_found', params: { name: 'Mer commune' } },
    ]);
  });

  it('demander à entrer : une ligue en activité à choisir, aucune dissoute', async () => {
    state.views['leagues'] = [
      open,
      { id: 'zz', name: 'Ancienne', dissolved_at: '2026-11-02T00:00:00Z' },
    ];
    await show();
    fireEvent.click(screen.getByRole('radio', { name: fr.decreeForm.models.league_join }));
    fireEvent.click(next());
    expect(screen.queryByRole('radio', { name: 'Ancienne' })).toBeNull();
    expect(next().hasAttribute('disabled')).toBe(true);
    fireEvent.click(screen.getByRole('radio', { name: 'Mer commune' }));
    fireEvent.click(next());
    fireEvent.click(screen.getByRole('button', { name: fr.decreeForm.submit }));
    await waitFor(() => expect(api.cityCommand).toHaveBeenCalled());
    expect(sent()?.[1]).toEqual({ model: 'league_join', params: { leagueId: L1 } });
  });

  it('quitter : aucun paramètre, la commande part vide', async () => {
    await show();
    pick(fr.decreeForm.models.league_leave);
    fireEvent.click(next());
    fireEvent.click(screen.getByRole('button', { name: fr.decreeForm.submit }));
    await waitFor(() => expect(api.cityCommand).toHaveBeenCalled());
    expect(sent()?.[1]).toEqual({ model: 'league_leave', params: {} });
  });

  it('admettre : la demande d’une autre cité à sa ligue, nommée ; aucune sans ligue', async () => {
    await show();
    pick(fr.decreeForm.models.league_admit);
    fireEvent.click(screen.getByRole('radio', { name: 'Thalassa demande à entrer' }));
    fireEvent.click(next());
    fireEvent.click(screen.getByRole('button', { name: fr.decreeForm.submit }));
    await waitFor(() => expect(api.cityCommand).toHaveBeenCalled());
    expect(sent()?.[1]).toEqual({ model: 'league_admit', params: { joinDecreeId: D1 } });
    cleanup();
    state.views['league_members'] = [];
    await show();
    pick(fr.decreeForm.models.league_admit);
    expect(screen.getByText(fr.decreeForm.noChoice.league_admit)).toBeTruthy();
  });

  it('admettre : une cité déjà membre active de la ligue n’est plus à admettre', async () => {
    state.views['league_members'] = [member, { ...member, city_id: 'c2' }];
    await show();
    pick(fr.decreeForm.models.league_admit);
    expect(screen.queryByRole('radio', { name: 'Thalassa demande à entrer' })).toBeNull();
    expect(screen.getByText(fr.decreeForm.noChoice.league_admit)).toBeTruthy();
  });

  it('verser : montant borné d’après decree_rules, vers la ligue de la cité', async () => {
    await show();
    pick(fr.decreeForm.models.league_contribution);
    expect(screen.getByText(/Mer commune/)).toBeTruthy();
    const amount = screen.getByLabelText(fr.decreeForm.amount);
    fireEvent.change(amount, { target: { value: '50' } });
    expect(next().hasAttribute('disabled')).toBe(true);
    fireEvent.change(amount, { target: { value: '1 200' } });
    fireEvent.click(next());
    fireEvent.click(screen.getByRole('button', { name: fr.decreeForm.submit }));
    await waitFor(() => expect(api.cityCommand).toHaveBeenCalled());
    expect(sent()?.[1]).toEqual({
      model: 'league_contribution',
      params: { leagueId: L1, amountOboles: 1200 },
    });
  });

  it('lecture des ligues en échec : annoncée ; en anglais, modèles en anglais', async () => {
    state.views['leagues'] = null;
    await show();
    expect(screen.getByRole('button', { name: fr.app.retry })).toBeTruthy();
    cleanup();
    state.views['leagues'] = [open];
    await show('en');
    expect(screen.getByRole('radio', { name: en.decreeForm.models.league_found })).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/Fonder|ligue/);
  });
});
