// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HouseProvider } from '../house';
import en from '../locales/en.json';
import fr from '../locales/fr.json';

// Olympiade en cours (#749) : `games_rules`, `my_games_standing`, l'horloge et l'heure de jeu sont simulées.
const CLOCK = { dailyCloseHour: 4, timezone: 'UTC' };
const state = vi.hoisted(() => ({
  views: {} as Record<string, unknown[] | null>,
  now: new Date(0),
  reads: [] as { view: string; filters: unknown }[],
  reloads: [] as string[],
}));
vi.mock('../data', () => ({
  useRows: (view: string, _c: string, _o: string, filters: unknown) => {
    state.reads.push({ view, filters });
    const rows = state.views[view] ?? null;
    return {
      rows,
      failed: rows === null && view in state.views,
      reload: () => (state.reloads.push(view), Promise.resolve(rows)),
    };
  },
  useClockRules: () => ({ rules: { clock: CLOCK }, failed: false }),
}));
vi.mock('../game-time', () => ({ useGameTime: () => state.now }));
const { CityGamesCurrent } = await import('./CityGamesCurrent');

// Lundi 5 janvier 1970 = jour de jeu 4 : l'Olympiade 0 va du jour 4 au jour 115 (112 jours).
const at = (day: number) => new Date(day * 86_400_000 + 12 * 3_600_000);
const rules = [
  {
    olympiad_days: 112,
    events: [{ id: 'operating_result' }, { id: 'sea_hours' }, { id: 'new_event' }],
  },
];
const standing = (event: string, rank: number | null, competitors: number) => ({
  event,
  rank,
  competitors,
});
async function show(language: 'fr' | 'en' = 'fr') {
  const instance = i18next.createInstance();
  await instance.use(initReactI18next).init({
    resources: { fr: { translation: fr }, en: { translation: en } },
    lng: language,
    interpolation: { escapeValue: false },
  });
  render(
    <I18nextProvider i18n={instance}>
      <HouseProvider
        value={{
          id: 'h1',
          name: 'Test',
          cityId: 'c1',
          accessToken: 't',
          cityName: 'Kallistè',
          cityNames: { c1: 'Kallistè' },
          citizenshipStatus: 'metic',
        }}
      >
        <CityGamesCurrent />
      </HouseProvider>
    </I18nextProvider>,
  );
}
afterEach(() => {
  cleanup();
  state.views = {};
  state.reads = [];
  state.reloads = [];
});

describe('onglet Cité : Olympiade en cours (#749)', () => {
  it('numéro, jours restants et rang provisoire de la maison dans chaque épreuve, sans score', async () => {
    state.now = at(10);
    state.views = {
      games_rules: rules,
      my_games_standing: [
        standing('operating_result', 2, 5),
        standing('sea_hours', null, 3),
        standing('new_event', 1, 1),
      ],
    };
    await show();
    expect(state.reads).toContainEqual({ view: 'my_games_standing', filters: { house_id: 'h1' } });
    expect(screen.getByRole('heading', { name: 'Olympiade 1 en cours' })).toBeTruthy();
    // Jours 10 à 115 : 106 jours, le jour présent compris.
    expect(screen.getByText('Il reste 106 jours avant les Jeux.')).toBeTruthy();
    expect(screen.getByText(fr.games.current.provisional)).toBeTruthy();
    const items = screen.getAllByRole('listitem').map((li) => li.textContent);
    expect(items).toEqual([
      `${fr.games.events.operating_result}Rang provisoire : 2 sur 5`,
      `${fr.games.events.sea_hours}${fr.games.current.unranked}`,
      'new_eventRang provisoire : 1 sur 1',
    ]);
    expect(screen.queryByText(/score/i)).toBeNull();
  });

  it('dernier jour : un jour restant, au singulier ; en anglais', async () => {
    state.now = at(115);
    state.views = { games_rules: rules, my_games_standing: [standing('sea_hours', 1, 2)] };
    await show('en');
    expect(screen.getByRole('heading', { name: 'Olympiad 1 in progress' })).toBeTruthy();
    expect(screen.getByText('1 day left before the Games.')).toBeTruthy();
    expect(screen.getByText('Provisional rank: 1 of 2')).toBeTruthy();
    expect(screen.getAllByText('Not ranked yet')).toHaveLength(2);
  });

  it('premier jour : rien n’est encore classé, même si une ligne porte un rang', async () => {
    state.now = at(4);
    state.views = { games_rules: rules, my_games_standing: [standing('sea_hours', 1, 2)] };
    await show();
    expect(screen.getByText(fr.games.current.firstDay)).toBeTruthy();
    expect(screen.queryByText(fr.games.current.provisional)).toBeNull();
    expect(screen.getAllByText(fr.games.current.unranked)).toHaveLength(3);
    expect(screen.queryByText(/Rang provisoire/)).toBeNull();
  });

  it('sans section games dans la configuration, la carte n’apparaît pas', async () => {
    state.now = at(10);
    state.views = { games_rules: [], my_games_standing: [] };
    await show();
    expect(screen.queryByRole('heading')).toBeNull();
  });

  it('lecture échouée ou illisible : le problème est annoncé et « Réessayer » relit les deux vues', async () => {
    state.now = at(10);
    state.views = { games_rules: rules, my_games_standing: null };
    await show();
    expect(screen.queryByText(/jours avant/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Réessayer' }));
    expect(state.reloads).toEqual(['games_rules', 'my_games_standing']);
    cleanup();
    state.views = { games_rules: [{ olympiad_days: 0, events: [] }], my_games_standing: [] };
    await show();
    expect(screen.getByRole('button', { name: 'Réessayer' })).toBeTruthy();
  });
});
