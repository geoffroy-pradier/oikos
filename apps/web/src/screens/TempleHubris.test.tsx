// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HouseProvider } from '../house';
import en from '../locales/en.json';
import fr from '../locales/fr.json';

// Hybris du temple (#736) : lectures simulées, vue par vue.
const state = vi.hoisted(() => ({ views: {} as Record<string, unknown[] | null> }));
vi.mock('../data', () => ({
  useRows: (view: string) => {
    const rows = view in state.views ? (state.views[view] ?? null) : [];
    return { rows, failed: rows === null, reload: () => Promise.resolve(rows) };
  },
}));
const { TempleHubris } = await import('./TempleHubris');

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

describe('Hybris du temple (#736)', () => {
  it('dit le palier en mots, sans chiffre, avec ce qui la fait monter et descendre', async () => {
    state.views = { my_hubris_tier: [{ house_id: 'h1', tier: 3 }] };
    await show();
    expect(screen.getByRole('heading', { name: 'Hybris et présages' })).toBeTruthy();
    expect(screen.getByText('Démesurée')).toBeTruthy();
    expect(screen.getByText(/Ce qui la fait monter\./)).toBeTruthy();
    expect(screen.getByText(/Ce qui la fait baisser\./)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/\d/);
  });

  it('sans ligne, le palier est le plus bas', async () => {
    await show();
    expect(screen.getByText('Sereine')).toBeTruthy();
  });

  it('le palier le plus haut se dit pour tout palier au-delà', async () => {
    state.views = { my_hubris_tier: [{ house_id: 'h1', tier: 40 }] };
    await show();
    expect(screen.getByText('Maudite')).toBeTruthy();
  });

  it('en anglais, le palier et l’interface sont en anglais', async () => {
    state.views = { my_hubris_tier: [{ house_id: 'h1', tier: 1 }] };
    await show('en');
    expect(screen.getByRole('heading', { name: 'Hubris and omens' })).toBeTruthy();
    expect(screen.getByText('Noticed')).toBeTruthy();
  });

  it('une lecture qui échoue est annoncée', async () => {
    state.views = { my_hubris_tier: null };
    await show();
    expect(screen.getByRole('alert')).toBeTruthy();
  });
});
