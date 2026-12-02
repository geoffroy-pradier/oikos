// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HouseProvider } from '../house';
import en from '../locales/en.json';
import fr from '../locales/fr.json';

// Onglet Cité, palmarès des Jeux (#749) : les lectures de `games_results` et de `houses` sont simulées.
const state = vi.hoisted(() => ({
  results: [] as unknown[] | null,
  houses: [] as unknown[] | null,
  reads: [] as { view: string; filters: unknown }[],
  reloads: [] as string[],
}));
vi.mock('../data', () => ({
  useRows: (
    view: string,
    _columns: string,
    _order: string,
    filters: unknown,
    latest?: { limit: number },
  ) => {
    state.reads.push({ view, filters });
    // Comme le vrai : les `limit` dernières lignes selon l'ordre, de la plus récente à la plus ancienne.
    const all = view === 'games_results' ? state.results : state.houses;
    const rows =
      all && latest
        ? [...all]
            .sort(
              (a, b) => (b as { olympiad: number }).olympiad - (a as { olympiad: number }).olympiad,
            )
            .slice(0, latest.limit)
        : all;
    return {
      rows: filters === null ? null : rows,
      failed: filters !== null && rows === null,
      reload: () => (state.reloads.push(view), Promise.resolve(rows)),
    };
  },
}));
vi.mock('./HouseLink', () => import('./house-link-mock'));
// L'Olympiade en cours a son test (`CityGamesCurrent.test.tsx`).
vi.mock('./CityGamesCurrent', () => ({ CityGamesCurrent: () => null }));
const { CityGames } = await import('./CityGames');

const rank = (extra: object = {}) => ({
  olympiad: 2,
  first_day: 20_300,
  last_day: 20_411,
  event: 'operating_result',
  rank: 1,
  house_id: 'h1',
  city_id: null,
  reward: 0,
  ...extra,
});
async function show(language: 'fr' | 'en' = 'fr') {
  const instance = i18next.createInstance();
  await instance.use(initReactI18next).init({
    resources: { fr: { translation: fr }, en: { translation: en } },
    lng: language,
    interpolation: { escapeValue: false },
  });
  const house = { id: 'h1', name: 'Test', cityId: 'c1', accessToken: 't', cityName: 'Kallistè' };
  render(
    <I18nextProvider i18n={instance}>
      <HouseProvider
        value={{ ...house, cityNames: { c1: 'Kallistè' }, citizenshipStatus: 'metic' }}
      >
        <CityGames />
      </HouseProvider>
    </I18nextProvider>,
  );
}
afterEach(() => {
  cleanup();
  state.results = [];
  state.houses = [];
  state.reads = [];
  state.reloads = [];
});

describe('onglet Cité : palmarès des Jeux (#749)', () => {
  it('aucune Olympiade conclue : la carte le dit, sans lire de maison', async () => {
    await show();
    expect(screen.getByText(fr.games.none)).toBeTruthy();
    expect(state.reads.filter((r) => r.view === 'houses').every((r) => r.filters === null)).toBe(
      true,
    );
  });

  it('une Olympiade : épreuves, rangs, maison liée, cité nommée, récompense seulement si non nulle', async () => {
    state.results = [
      rank({ reward: 7 }),
      rank({ rank: 2, house_id: 'h2' }),
      rank({ event: 'festival_spending', house_id: null, city_id: 'c1' }),
    ];
    state.houses = [
      { id: 'h1', name: 'Acropole' },
      { id: 'h2', name: 'Pirée' },
    ];
    await show();
    expect(state.reads.at(-1)).toEqual({ view: 'houses', filters: { id: ['h1', 'h2'] } });
    expect(screen.getByRole('heading', { name: 'Olympiade 3' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: fr.games.events.operating_result })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Acropole' }).getAttribute('href')).toBe('/maison/h1');
    expect(screen.getByRole('link', { name: 'Pirée' })).toBeTruthy();
    expect(screen.getByText('Kallistè')).toBeTruthy();
    // Une seule récompense non nulle ; aucun score nulle part.
    expect(screen.getAllByText(/^Récompense/)).toHaveLength(1);
    expect(screen.queryByText(/score/i)).toBeNull();
  });

  it('en anglais : titres et épreuves traduits', async () => {
    state.results = [rank()];
    state.houses = [{ id: 'h1', name: 'Acropole' }];
    await show('en');
    expect(screen.getByRole('heading', { name: 'Olympiad 3' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: en.games.events.operating_result })).toBeTruthy();
  });

  it('une maison absente de la vue est dite inconnue ; une épreuve inconnue porte son identifiant', async () => {
    state.results = [rank({ house_id: 'h9' }), rank({ event: 'new_event' })];
    state.houses = [{ id: 'h1', name: 'Acropole' }];
    await show();
    expect(screen.getByText(fr.games.unknownHouse)).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'new_event' })).toBeTruthy();
  });

  it("lecture à la borne : l'Olympiade la plus ancienne, peut-être coupée, n'est pas montrée et on le dit", async () => {
    const full = (olympiad: number) =>
      Array.from({ length: 10 }, (_, i) => rank({ olympiad, rank: i + 1 }));
    // 13 Olympiades de dix rangs : la lecture borne à 120 rangs, soit les olympiades 12 à 1 ; la 0 n'est pas lue.
    state.results = Array.from({ length: 13 }, (_, n) => full(n)).flat();
    state.houses = [{ id: 'h1', name: 'Acropole' }];
    await show();
    expect(screen.getByRole('heading', { name: 'Olympiade 13' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Olympiade 3' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Olympiade 2' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Olympiade 1' })).toBeNull();
    expect(screen.getByText(fr.games.older)).toBeTruthy();
  });

  it('sous la borne, aucune mention des Olympiades plus anciennes', async () => {
    state.results = [rank()];
    state.houses = [{ id: 'h1', name: 'Acropole' }];
    await show();
    expect(screen.queryByText(fr.games.older)).toBeNull();
  });

  it('lecture échouée : le problème est annoncé et « Réessayer » relit les deux vues', async () => {
    state.results = null;
    await show();
    fireEvent.click(screen.getByRole('button'));
    expect(state.reloads).toEqual(['games_results', 'houses']);
  });
});
