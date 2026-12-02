// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HouseProvider } from '../house';
import fr from '../locales/fr.json';

// Export des comptes sur l'écran Comptes (#752) : offert au seul Mécène, remis entier, échec annoncé.
const state = vi.hoisted(() => ({
  rights: [] as unknown[],
  read: null as unknown,
  saved: [] as string[],
}));
vi.mock('../data', () => ({ useRows: () => ({ rows: state.rights }) }));
vi.mock('../accounts-export', () => ({
  readAccountsExport: () => Promise.resolve(state.read),
  accountsCsv: () => 'csv',
  saveFile: (name: string) => state.saved.push(name),
}));
const { AccountsExport } = await import('./AccountsExport');

async function show() {
  const instance = i18next.createInstance();
  await instance.use(initReactI18next).init({
    resources: { fr: { translation: fr } },
    lng: 'fr',
    interpolation: { escapeValue: false },
  });
  const house = { id: 'h1', name: 'Maison Ålcméon', cityId: 'c1', accessToken: 't', cityName: 'K' };
  return render(
    <I18nextProvider i18n={instance}>
      <HouseProvider value={{ ...house, cityNames: { c1: 'K' }, citizenshipStatus: 'metic' }}>
        <AccountsExport />
      </HouseProvider>
    </I18nextProvider>,
  );
}
const running = { starts_at: '2026-01-01T00:00:00Z', ends_at: '2999-01-01T00:00:00Z' };
afterEach(() => {
  cleanup();
  Object.assign(state, { rights: [], read: null, saved: [] });
});

describe('export des comptes (#752)', () => {
  it('rien sans droit Mécène en cours, ni pour un droit fini', async () => {
    await show();
    expect(screen.queryByRole('button')).toBeNull();
    cleanup();
    state.rights = [{ ...running, ends_at: '2026-01-31T00:00:00Z' }];
    await show();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('le Mécène exporte un fichier nommé d’après sa maison ; un échec est annoncé, sans fichier', async () => {
    state.rights = [running];
    await show();
    const button = screen.getByRole('button', { name: fr.accounts.export.action });
    fireEvent.click(button);
    expect(await screen.findByRole('alert')).toHaveProperty(
      'textContent',
      fr.accounts.export.failed,
    );
    expect(state.saved).toEqual([]);
    state.read = { entries: [], flows: [], income: [] };
    fireEvent.click(button);
    await vi.waitFor(() => expect(state.saved).toEqual(['comptes-Maison-Alcmeon.csv']));
  });
});
