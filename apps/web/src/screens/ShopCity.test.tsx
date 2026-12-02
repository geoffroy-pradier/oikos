// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HouseProvider } from '../house';
import fr from '../locales/fr.json';

// Onglet Cité de la boutique (9, #753) : ornements posés et maison qui les signe.
const state = vi.hoisted(() => ({
  ornaments: [] as unknown[],
  failed: false,
  houses: [{ id: 'h2', name: 'Maison Pythéas' }] as unknown[],
}));
vi.mock('../data', () => ({
  useRows: (view: string, _columns: string, _order: string, filters: Record<string, string>) => {
    if (view === 'city_ornaments') {
      expect(filters).toEqual({ city_id: 'c1' });
      return { rows: state.failed ? null : state.ornaments, failed: state.failed, reload: vi.fn() };
    }
    return { rows: state.houses, failed: false, reload: vi.fn() };
  },
}));
const { ShopCity } = await import('./ShopCity');

const ornament = (id: string, name: string, donor: string | null) => ({
  id,
  ornament: name,
  donor_house_id: donor,
  placed_at: '2026-11-20T10:00:00Z',
});
async function show() {
  const instance = i18next.createInstance();
  await instance.use(initReactI18next).init({
    resources: { fr: { translation: fr } },
    lng: 'fr',
    interpolation: { escapeValue: false },
  });
  const house = {
    id: 'h1',
    name: 'Test',
    cityId: 'c1',
    accessToken: 'jeton',
    cityName: 'Kallistè',
  };
  render(
    <I18nextProvider i18n={instance}>
      <HouseProvider
        value={{ ...house, cityNames: { c1: 'Kallistè' }, citizenshipStatus: 'metic' }}
      >
        <ShopCity />
      </HouseProvider>
    </I18nextProvider>,
  );
}
afterEach(() => {
  cleanup();
  Object.assign(state, { ornaments: [], failed: false });
});

describe('onglet Cité de la boutique (#753)', () => {
  it('liste les ornements de la cité avec leur donateur, ou « anonyme », sans jamais de montant', async () => {
    state.ornaments = [ornament('a', 'fountain', 'h2'), ornament('b', 'stele', null)];
    await show();
    expect(screen.getByText(fr.shop.city.ornaments.fountain)).toBeTruthy();
    expect(screen.getByText(/Don de Maison Pythéas, posé le 20 novembre 2026/)).toBeTruthy();
    expect(screen.getByText(/Don anonyme, posé le 20 novembre 2026/)).toBeTruthy();
    expect(screen.queryByText(/€/)).toBeNull();
  });

  it('une signature dont la maison n’est plus lue ne devine aucun nom', async () => {
    state.houses = [];
    state.ornaments = [ornament('a', 'statue', 'h9')];
    await show();
    expect(screen.getByText(/Don de Maison inconnue/)).toBeTruthy();
  });

  it('une cité sans ornement le dit ; une lecture en échec n’est pas une cité vide', async () => {
    await show();
    expect(screen.getByText(fr.shop.city.none)).toBeTruthy();
    cleanup();
    state.failed = true;
    await show();
    expect(screen.getByRole('button', { name: fr.app.retry })).toBeTruthy();
    expect(screen.queryByText(fr.shop.city.none)).toBeNull();
  });
});
