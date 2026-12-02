// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import { afterEach, expect, it, vi } from 'vitest';
import { HouseProvider } from '../house';
import en from '../locales/en.json';

// Export des comptes (#752) : un module qui ne se charge pas rend le bouton et l'annonce, sans fichier.
vi.mock('../data', () => ({
  useRows: () => ({
    rows: [{ starts_at: '2026-01-01T00:00:00Z', ends_at: '2999-01-01T00:00:00Z' }],
  }),
}));
vi.mock('../accounts-export', () => {
  throw new Error('Failed to fetch dynamically imported module');
});
const { AccountsExport } = await import('./AccountsExport');
afterEach(cleanup);

it('module de l’export introuvable : erreur annoncée, bouton rendu', async () => {
  const instance = i18next.createInstance();
  await instance.use(initReactI18next).init({
    resources: { en: { translation: en } },
    lng: 'en',
    interpolation: { escapeValue: false },
  });
  const house = { id: 'h1', name: 'Test', cityId: 'c1', accessToken: 't', cityName: 'K' };
  render(
    <I18nextProvider i18n={instance}>
      <HouseProvider value={{ ...house, cityNames: { c1: 'K' }, citizenshipStatus: 'metic' }}>
        <AccountsExport />
      </HouseProvider>
    </I18nextProvider>,
  );
  const button = screen.getByRole('button', { name: en.accounts.export.action });
  fireEvent.click(button);
  expect(await screen.findByRole('alert')).toHaveProperty(
    'textContent',
    en.accounts.export.unloaded,
  );
  expect(button).toHaveProperty('disabled', false);
  expect(button.textContent).toBe(en.accounts.export.action);
});
