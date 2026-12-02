// @vitest-environment jsdom
import { gameDayAt } from '@oikos/sim';
import { cleanup, render, screen, within } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HouseProvider } from '../house';
import en from '../locales/en.json';
import fr from '../locales/fr.json';

// Conflits en cours (#743) : lectures simulées vue par vue.
const CLOCK = { dailyCloseHour: 4, timezone: 'Europe/Athens' };
const state = vi.hoisted(() => ({ views: {} as Record<string, unknown[] | null>, clock: true }));
vi.mock('../data', () => ({
  useRows: (view: string) => {
    const rows = view in state.views ? (state.views[view] ?? null) : [];
    return { rows, failed: rows === null, reload: () => Promise.resolve(rows) };
  },
  useClockRules: () => ({ rules: state.clock ? { clock: CLOCK } : null }),
}));
const { CityConflicts } = await import('./CityConflicts');

const today = gameDayAt(new Date(), CLOCK);
const conflict = (id: string, kind: string, over: object = {}) => ({
  id,
  kind,
  declaring_city_id: 'c2',
  declaring_league_id: null,
  target_city_id: 'c3',
  target_league_id: null,
  effect_bps: 0,
  start_day: today - 2,
  end_day: today + 3,
  ended_at: null,
  outcome: null,
  ...over,
});
const sides = (id: string, declarer: string[], target: string[]) => [
  ...declarer.map((city) => ({ conflict_id: id, city_id: city, side: 'declarer' })),
  ...target.map((city) => ({ conflict_id: id, city_id: city, side: 'target' })),
];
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
          cityNames: { c1: 'Kallistè', c2: 'Thalassa', c3: 'Oreia', c4: 'Elaia' },
          citizenshipStatus: 'citizen',
        }}
      >
        <CityConflicts />
      </HouseProvider>
    </I18nextProvider>,
  );
}
afterEach(() => {
  cleanup();
  state.views = {};
  state.clock = true;
});

describe('conflits en cours (#743)', () => {
  it('aucun conflit : le dit ; un conflit fini n’est pas en cours', async () => {
    state.views = { conflicts: [conflict('k0', 'embargo', { ended_at: '2026-11-30T00:00:00Z' })] };
    await show();
    expect(screen.getByText(fr.conflicts.none)).toBeTruthy();
  });

  it('camps, genre, effet et jours restants ; le conflit de la cité passe d’abord', async () => {
    state.views = {
      conflicts: [
        conflict('k1', 'embargo', { effect_bps: 2500, target_league_id: 'l1' }),
        conflict('k2', 'blockade', {
          declaring_city_id: 'c1',
          target_city_id: 'c4',
          end_day: today,
        }),
      ],
      conflict_sides: [...sides('k1', ['c2'], ['c3', 'c4']), ...sides('k2', ['c1'], ['c4'])],
      leagues: [{ id: 'l1', name: 'Mer commune' }],
    };
    await show();
    const [first, second] = screen.getAllByRole('listitem') as [HTMLElement, HTMLElement];
    expect(within(first).getByRole('heading').textContent).toBe('Blocus');
    expect(within(first).getByText(fr.conflicts.yours)).toBeTruthy();
    expect(within(first).getByText(fr.conflicts.left_zero)).toBeTruthy();
    expect(within(first).getByText(/^Aucun départ entre une cité/)).toBeTruthy();
    expect(within(second).getByText('Thalassa')).toBeTruthy();
    expect(within(second).getByText('Oreia et Elaia (Mer commune)')).toBeTruthy();
    expect(within(second).getByText(/^Droit de port majoré de 25\s?%/)).toBeTruthy();
    expect(within(second).getByText('3 jours restants.')).toBeTruthy();
    expect(within(second).queryByText(fr.conflicts.yours)).toBeNull();
  });

  it('la contribution de la maison, dite ; les scores des camps restent secrets en cours de conflit', async () => {
    state.views = {
      conflicts: [conflict('k1', 'embargo'), conflict('k2', 'blockade')],
      conflict_sides: [...sides('k1', ['c2'], ['c1']), ...sides('k2', ['c2'], ['c3'])],
      my_conflict_contributions: [
        { conflict_id: 'k1', value_oboles: 400 },
        { conflict_id: 'k1', value_oboles: 200 },
      ],
    };
    await show();
    const [first, second] = screen.getAllByRole('listitem') as [HTMLElement, HTMLElement];
    expect(within(first).getByText('Votre maison a apporté 100 drachmes.')).toBeTruthy();
    expect(within(second).getByText(fr.conflicts.gaveNothing)).toBeTruthy();
    expect(screen.getByText(fr.conflicts.scoresHidden)).toBeTruthy();
    expect(screen.queryByText(/^Scores/)).toBeNull();
  });

  it('conflit fini : issue, scores des camps, vainqueur et tribut lus dans la résolution', async () => {
    state.views = {
      conflicts: [
        conflict('k1', 'embargo', { ended_at: '2026-11-30T00:00:00Z', outcome: 'expired' }),
      ],
      conflict_sides: sides('k1', ['c2'], ['c3']),
      conflict_resolutions: [
        {
          conflict_id: 'k1',
          declarer_score: 1200,
          target_score: 900,
          winner_side: 'declarer',
          tribute_oboles: 60,
        },
      ],
    };
    await show();
    expect(screen.getByRole('heading', { name: fr.conflicts.finished })).toBeTruthy();
    expect(screen.getByText(fr.conflicts.outcomes.expired)).toBeTruthy();
    expect(
      screen.getByText(
        /^Scores\s: 1\s200 contre 900\s; vainqueur\s: le camp qui déclare\s; tribut\s: 10 drachmes\.$/,
      ),
    ).toBeTruthy();
  });

  it('sans horloge du monde, aucun décompte inventé', async () => {
    state.clock = false;
    state.views = {
      conflicts: [conflict('k1', 'privateering', { effect_bps: 5000 })],
      conflict_sides: sides('k1', ['c2'], ['c3']),
    };
    await show();
    expect(
      screen.getByText(/^Les trajets entre les deux camps s'allongent de 50\s?%/),
    ).toBeTruthy();
    expect(screen.queryByText(/restants?\.$/)).toBeNull();
  });

  it('sans horloge du monde, aucun décompte inventé', async () => {
    state.clock = false;
    state.views = {
      conflicts: [conflict('k1', 'privateering', { effect_bps: 5000 })],
      conflict_sides: sides('k1', ['c2'], ['c3']),
    };
    await show();
    expect(
      screen.getByText(/^Les trajets entre les deux camps s'allongent de 50\s?%/),
    ).toBeTruthy();
    expect(screen.queryByText(/restants?\.$/)).toBeNull();
  });

  it('ligue inconnue de la vue : pas de parenthèses vides ; niveaux de titres sans saut', async () => {
    state.views = {
      conflicts: [
        conflict('k1', 'embargo', { declaring_league_id: 'l9' }),
        conflict('k2', 'blockade', { ended_at: '2026-11-30T00:00:00Z', outcome: 'expired' }),
      ],
      conflict_sides: [...sides('k1', ['c2'], ['c3']), ...sides('k2', ['c2'], ['c3'])],
    };
    await show();
    expect(screen.getAllByText('Thalassa', { selector: 'dd' })).toHaveLength(2);
    expect(document.body.textContent).not.toContain('()');
    const levels = screen.getAllByRole('heading').map((h) => h.tagName);
    expect(levels).toEqual(['H2', 'H3', 'H3', 'H4']);
  });

  it('lecture en échec annoncée et relue ; en anglais, sans mot français', async () => {
    state.views = { conflicts: null };
    await show();
    expect(screen.getByRole('button', { name: fr.app.retry })).toBeTruthy();
    cleanup();
    state.views = {
      conflicts: [conflict('k1', 'embargo')],
      conflict_sides: sides('k1', ['c2'], ['c3']),
    };
    await show('en');
    expect(screen.getByText('3 days left.')).toBeTruthy();
    expect(screen.getByText('Declaring camp:')).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/Camp|restants|Embargo majoré/);
  });
});
