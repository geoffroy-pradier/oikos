// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HouseProvider } from '../house';
import en from '../locales/en.json';
import fr from '../locales/fr.json';

// Hybris et présages du temple (#736) : lectures simulées, vue par vue.
const state = vi.hoisted(() => ({ views: {} as Record<string, unknown[] | null> }));
vi.mock('../data', () => ({
  useRows: (view: string) => {
    const rows = view in state.views ? (state.views[view] ?? null) : [];
    return { rows, failed: rows === null, reload: () => Promise.resolve(rows) };
  },
}));
vi.mock('../game-time', () => ({ useGameTime: () => new Date('2024-10-01T12:00:00Z') }));
const { TempleHubris } = await import('./TempleHubris');

const omen = (extra = {}) => ({
  id: 'o1',
  house_id: 'h1',
  text_fr: 'Une fumée <b>noire</b> monte du port.',
  text_en: 'Black smoke rises from the harbour.',
  omen_day: 20_000,
  due_day: 20_003,
  outcome: null,
  model: null,
  oboles: null,
  good_id: null,
  quantity: null,
  resumes_at: null,
  ...extra,
});

async function show(lng: 'fr' | 'en' = 'fr') {
  const instance = i18next.createInstance();
  await instance.use(initReactI18next).init({
    resources: { fr: { translation: fr }, en: { translation: en } },
    lng,
    interpolation: { escapeValue: false },
  });
  const house = { id: 'h1', name: 'Test', cityId: 'c1', accessToken: 't', cityName: 'Kallistè' };
  return render(
    <I18nextProvider i18n={instance}>
      <HouseProvider value={{ ...house, cityNames: {}, citizenshipStatus: 'metic' }}>
        <TempleHubris />
      </HouseProvider>
    </I18nextProvider>,
  );
}
afterEach(() => {
  cleanup();
  state.views = {};
});

describe('Hybris et présages (#736)', () => {
  it('dit le palier en mots, sans chiffre, avec ce qui la fait monter et descendre', async () => {
    state.views = { my_hubris_tier: [{ house_id: 'h1', tier: 3 }] };
    await show();
    expect(screen.getByRole('heading', { name: 'Hybris et présages' })).toBeTruthy();
    expect(screen.getByText('Démesurée')).toBeTruthy();
    expect(screen.getByText(/Ce qui la fait monter\./)).toBeTruthy();
    expect(screen.getByText(/Ce qui la fait baisser\./)).toBeTruthy();
    expect(screen.getByText('Aucun présage en cours.')).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/\b3\b/);
  });

  it('sans ligne, le palier est le plus bas', async () => {
    await show();
    expect(screen.getByText('Sereine')).toBeTruthy();
  });

  it('présage en attente : texte brut, échéance et moyen de l’éviter', async () => {
    state.views = { my_omens: [omen()] };
    await show();
    expect(screen.getByText('Une fumée <b>noire</b> monte du port.')).toBeTruthy();
    expect(document.querySelector('b')).toBeNull();
    expect(screen.getByText(/Némésis tranchera au plus tard le 7 octobre 2024/)).toBeTruthy();
    expect(screen.getByText(/Pour l'éviter/)).toBeTruthy();
  });

  it('sanctions passées avec leur effet', async () => {
    state.views = {
      my_omens: [
        omen({ id: 'a', omen_day: 19_000, due_day: 19_003, outcome: 'averted' }),
        omen({
          id: 'b',
          omen_day: 19_100,
          due_day: 19_103,
          outcome: 'struck',
          model: 'lawsuit',
          oboles: 120,
        }),
        omen({
          id: 'c',
          omen_day: 19_200,
          due_day: 19_203,
          outcome: 'struck',
          model: 'warehouse_fire',
          good_id: 'wheat',
          quantity: 40,
        }),
      ],
    };
    await show();
    expect(screen.getByText('Aucun présage en cours.')).toBeTruthy();
    const items = within(screen.getByRole('list')).getAllByRole('listitem');
    expect(items).toHaveLength(3);
    expect(items[0]?.textContent).toContain("Incendie d'entrepôt : 40 Blé sont partis en fumée.");
    expect(items[1]?.textContent).toContain('Procès : une amende de');
    expect(items[2]?.textContent).toContain("Évitée : rien n'est arrivé.");
  });

  it('artisan déserté, navire perdu et palier le plus bas', async () => {
    const struck = (id: string, model: string, extra = {}) =>
      omen({ id, due_day: 19_003 + id.length, outcome: 'struck', model, ...extra });
    state.views = {
      my_hubris_tier: [{ house_id: 'h1', tier: 0 }],
      my_omens: [
        struck('a', 'artisan_desertion', { omen_day: 19_100, resumes_at: '2999-01-01T00:00:00Z' }),
        struck('bb', 'artisan_desertion', { omen_day: 19_101, resumes_at: '2020-01-01T00:00:00Z' }),
        struck('ccc', 'ship_lost', { omen_day: 19_102 }),
        struck('dddd', 'warehouse_fire', { omen_day: 19_103, quantity: 5 }),
      ],
    };
    await show();
    expect(screen.getByText('Sereine')).toBeTruthy();
    const text = within(screen.getByRole('list'))
      .getAllByRole('listitem')
      .map((li) => li.textContent);
    expect(text.join('|')).toContain("Incendie d'entrepôt : une part d'un de vos stocks");
    expect(text.join('|')).toContain('Navire perdu : toute sa cargaison est perdue.');
    expect(text.join('|')).toContain('puis a repris.');
    expect(text.join('|')).toMatch(/atelier est arrêté jusqu'au .*2999/);
  });

  it('en anglais, texte du présage et interface en anglais', async () => {
    state.views = { my_omens: [omen()] };
    await show('en');
    expect(screen.getByText('Black smoke rises from the harbour.')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Hubris and omens' })).toBeTruthy();
  });

  it('une lecture qui échoue est annoncée', async () => {
    state.views = { my_omens: null };
    await show();
    expect(screen.getByRole('alert')).toBeTruthy();
  });
});
