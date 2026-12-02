// @vitest-environment jsdom
import { gameDayAt } from '@oikos/sim';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HouseProvider } from '../house';
import en from '../locales/en.json';
import fr from '../locales/fr.json';

// Conflits en cours (#743) : lectures simulées vue par vue.
const CLOCK = { dailyCloseHour: 4, timezone: 'Europe/Athens' };
const state = vi.hoisted(() => ({
  views: {} as Record<string, unknown[] | null>,
  clock: true,
  reloads: {} as Record<string, () => void>,
  contribute: vi.fn(),
}));
vi.mock('../data', async () => {
  const { useReducer } = await import('react');
  return {
    // Une relecture rend de nouveau l'écran qui l'a demandée, sur les lignes alors en vigueur.
    useRows: (view: string) => {
      const [, reread] = useReducer((n: number) => n + 1, 0);
      const rows = view in state.views ? (state.views[view] ?? null) : [];
      return {
        rows,
        failed: rows === null,
        reload: () => {
          state.reloads[view]?.();
          reread();
          return Promise.resolve(rows);
        },
      };
    },
    useClockRules: () => ({ rules: state.clock ? { clock: CLOCK } : null }),
    useShipRules: () => ({
      rules: { classes: [] },
      failed: false,
      reload: () => Promise.resolve(),
    }),
  };
});
vi.mock('../api', () => ({ contributeToConflict: state.contribute }));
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
async function show(language: 'fr' | 'en' = 'fr', status: 'citizen' | 'metic' = 'citizen') {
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
          citizenshipStatus: status,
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
  state.reloads = {};
  state.contribute.mockReset();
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

describe('contribution à un conflit en cours (#1297)', () => {
  const RULES = [{ tribute_share_bps: 500, honor_gain: 40, supplies: [] }];
  // k1 : la cité de la maison (c1) est dans un camp ; k2 : elle n'y est pas.
  const open = (extra: Record<string, unknown[] | null> = {}) => {
    state.views = {
      conflicts: [conflict('k1', 'embargo'), conflict('k2', 'blockade')],
      conflict_sides: [...sides('k1', ['c2'], ['c1']), ...sides('k2', ['c2'], ['c3'])],
      conflict_rules: RULES,
      my_treasury: [{ balance: 1000 }],
      ...extra,
    };
  };
  const give = async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Contribuer' }));
    const sheet = within(await screen.findByRole('dialog', { name: 'Contribuer au conflit' }));
    fireEvent.change(sheet.getByLabelText(/^Oboles à verser/), { target: { value: '120' } });
    // Monnaie, vivres, galères : le récapitulatif est la quatrième étape.
    for (let step = 0; step < 3; step++)
      fireEvent.click(sheet.getByRole('button', { name: 'Continuer' }));
    return sheet;
  };

  it('le bouton n’est que sur le conflit où la cité de la maison est engagée', async () => {
    open();
    await show();
    const [first, second] = screen.getAllByRole('listitem') as [HTMLElement, HTMLElement];
    expect(within(first).getByRole('button', { name: 'Contribuer' })).toBeTruthy();
    expect(within(second).queryByRole('button')).toBeNull();
  });

  it('aucun bouton pour un métèque, sans règles ouvertes, ni sur un conflit fini', async () => {
    open();
    await show('fr', 'metic');
    expect(screen.queryByRole('button', { name: 'Contribuer' })).toBeNull();
    cleanup();
    open({ conflict_rules: [] });
    await show();
    expect(screen.queryByRole('button', { name: 'Contribuer' })).toBeNull();
    cleanup();
    open({
      conflicts: [
        conflict('k1', 'embargo', { ended_at: '2026-11-30T00:00:00Z', outcome: 'expired' }),
      ],
    });
    await show();
    expect(screen.queryByRole('button', { name: 'Contribuer' })).toBeNull();
  });

  it('une règle illisible ou une lecture en échec ne retire que le bouton : les conflits restent lisibles', async () => {
    open({ conflict_rules: [{ tribute_share_bps: 'x' }] });
    await show();
    expect(screen.queryByRole('button', { name: fr.app.retry })).toBeNull();
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    expect(screen.queryByRole('button', { name: 'Contribuer' })).toBeNull();
    cleanup();
    open({ conflict_rules: null });
    await show();
    expect(screen.queryByRole('button', { name: fr.app.retry })).toBeNull();
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    expect(screen.queryByRole('button', { name: 'Contribuer' })).toBeNull();
  });

  it('versée : la commande part pour ce conflit, la contribution est relue et annoncée, avec le foyer', async () => {
    open();
    const reread = vi.fn();
    state.reloads['my_conflict_contributions'] = reread;
    state.contribute.mockResolvedValue({
      ok: true,
      replayed: false,
      data: { valueOboles: 120, galleyShipIds: [] },
    });
    await show();
    const sheet = await give();
    fireEvent.click(sheet.getByRole('button', { name: /^Verser / }));
    await waitFor(() => expect(reread).toHaveBeenCalled());
    expect(state.contribute.mock.calls[0]?.[0]).toMatchObject({
      conflictId: 'k1',
      oboles: 120,
      expectedValueOboles: 120,
    });
    const done = await screen.findByText('Contribution versée : 20 drachmes pour votre camp.');
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(done));
  });

  it('les scores d’un conflit en cours ne paraissent ni dans la feuille ni après l’envoi', async () => {
    // Un autre conflit, fini, a une résolution aux scores reconnaissables : ils se lisent pour lui seul.
    open({
      conflicts: [
        conflict('k1', 'embargo'),
        conflict('k3', 'blockade', { ended_at: '2026-11-30T00:00:00Z', outcome: 'expired' }),
      ],
      conflict_sides: [...sides('k1', ['c2'], ['c1']), ...sides('k3', ['c2'], ['c3'])],
      conflict_resolutions: [
        {
          conflict_id: 'k3',
          declarer_score: 777777,
          target_score: 555555,
          winner_side: 'declarer',
          tribute_oboles: 0,
        },
      ],
    });
    state.contribute.mockResolvedValue({
      ok: true,
      replayed: false,
      data: { valueOboles: 120, galleyShipIds: [] },
    });
    await show();
    const [ongoing, finished] = screen.getAllByRole('listitem') as [HTMLElement, HTMLElement];
    expect(finished.textContent).toMatch(/777\p{Zs}777/u);
    const sheet = await give();
    const dialog = screen.getByRole('dialog');
    expect(dialog.textContent).not.toMatch(/777|555|Scores/);
    fireEvent.click(sheet.getByRole('button', { name: /^Verser / }));
    await screen.findByText(/^Contribution versée/);
    expect(ongoing.textContent).not.toMatch(/777|555|Scores/);
    expect(screen.getByText(fr.conflicts.scoresHidden)).toBeTruthy();
  });

  it('une relecture qui ferme les règles ne démonte pas la feuille : le refus reste visible', async () => {
    open();
    state.reloads['conflict_rules'] = () => {
      state.views['conflict_rules'] = [];
      state.views['conflicts'] = [];
    };
    state.contribute.mockResolvedValue({
      ok: false,
      error: { code: 'CONFLICT_NOT_FOUND', message: 'x' },
    });
    await show();
    const sheet = await give();
    fireEvent.click(sheet.getByRole('button', { name: /^Verser / }));
    await waitFor(() => expect(screen.getByText(fr.conflicts.none)).toBeTruthy());
    expect(sheet.getByRole('alert').textContent).toContain('Aucun conflit en cours');
    expect(screen.getByRole('dialog', { name: 'Contribuer au conflit' })).toBeTruthy();
  });

  it('un refus de l’API s’affiche en mots et fait relire les règles', async () => {
    open();
    const reread = vi.fn();
    state.reloads['conflict_rules'] = reread;
    state.contribute.mockResolvedValue({
      ok: false,
      error: { code: 'CONFLICT_NOT_FOUND', message: 'x' },
    });
    await show();
    const sheet = await give();
    fireEvent.click(sheet.getByRole('button', { name: /^Verser / }));
    await waitFor(() =>
      expect(sheet.getByRole('alert').textContent).toContain('Aucun conflit en cours'),
    );
    expect(reread).toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: 'Contribuer au conflit' })).toBeTruthy();
  });

  it('en anglais, le bouton et la feuille sont traduits', async () => {
    open();
    await show('en');
    fireEvent.click(screen.getByRole('button', { name: 'Contribute' }));
    expect(await screen.findByRole('dialog', { name: 'Contribute to the conflict' })).toBeTruthy();
  });
});
