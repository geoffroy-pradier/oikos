// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HouseProvider } from '../house';
import en from '../locales/en.json';
import fr from '../locales/fr.json';

// Ligue de la cité (#743) : lectures simulées vue par vue.
const state = vi.hoisted(() => ({ views: {} as Record<string, unknown[] | null> }));
vi.mock('../data', () => ({
  useRows: (view: string) => {
    const rows = view in state.views ? (state.views[view] ?? null) : [];
    return { rows, failed: rows === null, reload: () => Promise.resolve(rows) };
  },
}));
const { CityLeague } = await import('./CityLeague');

async function show(language: 'fr' | 'en' = 'fr') {
  const instance = i18next.createInstance();
  await instance.use(initReactI18next).init({
    resources: { fr: { translation: fr }, en: { translation: en } },
    lng: language,
    interpolation: { escapeValue: false },
  });
  const house = { id: 'h1', name: 'Test', cityId: 'c1', accessToken: 't', cityName: 'Kallistè' };
  return render(
    <I18nextProvider i18n={instance}>
      <HouseProvider
        value={{
          ...house,
          cityNames: { c1: 'Kallistè', c2: 'Thalassa', c3: 'Oreia' },
          citizenshipStatus: 'citizen',
        }}
      >
        <CityLeague />
      </HouseProvider>
    </I18nextProvider>,
  );
}
const member = (city: string, joined: string, left: string | null = null) => ({
  league_id: 'l1',
  city_id: city,
  joined_at: joined,
  left_at: left,
});
const league = {
  leagues: [{ id: 'l1', name: 'Mer commune', hegemon_city_id: 'c2', dissolved_at: null }],
  league_members: [
    member('c1', '2026-11-10T00:00:00Z'),
    member('c2', '2026-11-01T00:00:00Z'),
    member('c3', '2026-11-02T00:00:00Z', '2026-11-05T00:00:00Z'),
  ],
  league_treasury: [{ league_id: 'l1', balance: 1200 }],
  city_rates: [{ city_id: 'c1', port_dues_discount_bps: 2500 }],
};
afterEach(() => {
  cleanup();
  state.views = {};
});

describe('ligue de la cité (#743)', () => {
  it('sans ligue : état vide qui renvoie aux décrets', async () => {
    state.views = { league_members: [] };
    await show();
    expect(screen.getByText(fr.league.none)).toBeTruthy();
    expect(screen.getByText(fr.league.noneHint)).toBeTruthy();
  });

  it('ligue, hégémon, membres présents seuls (le plus ancien d’abord), trésor et tarif', async () => {
    state.views = league;
    await show();
    expect(await screen.findByText('Ligue « Mer commune »')).toBeTruthy();
    expect(screen.getByText('Cité hégémon : Thalassa')).toBeTruthy();
    const members = screen.getAllByRole('listitem').map((item) => item.textContent);
    expect(members).toHaveLength(2);
    expect(members[0]).toMatch(/^Thalassa\s?hégémon/);
    expect(members[1]).toMatch(/^Kallistè/);
    expect(screen.queryByText(/Oreia/)).toBeNull();
    expect(screen.getByText('Trésor de la ligue : 200 drachmes')).toBeTruthy();
    expect(
      screen.getByText(/^Droit de port réduit de 25\s?% entre les cités membres$/),
    ).toBeTruthy();
  });

  it('lecture en échec annoncée et relue ; en anglais, formats et mots anglais', async () => {
    state.views = { ...league, league_treasury: null };
    await show();
    expect(await screen.findByRole('button', { name: fr.app.retry })).toBeTruthy();
    cleanup();
    state.views = { ...league, city_rates: [{ city_id: 'c1', port_dues_discount_bps: 0 }] };
    await show('en');
    expect(await screen.findByText('League treasury: 200 drachmas')).toBeTruthy();
    expect(screen.getByText('Hegemon city: Thalassa')).toBeTruthy();
    expect(screen.getByText(en.league.noDiscount)).toBeTruthy();
    expect(document.body.textContent).toContain('member since Nov 1, 2026');
    expect(document.body.textContent).not.toMatch(/Trésor|drachmes|hégémon|depuis/);
  });
});
