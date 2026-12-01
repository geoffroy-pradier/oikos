// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HouseProvider } from '../house';
import en from '../locales/en.json';
import fr from '../locales/fr.json';

// Écran Banques (#733) : lectures simulées vue par vue, commandes espionnées.
const state = vi.hoisted(() => ({ views: {} as Record<string, unknown[] | null> }));
vi.mock('../data', () => ({
  useRows: (view: string) => {
    const rows = view in state.views ? (state.views[view] ?? null) : [];
    return { rows, failed: rows === null, reload: () => Promise.resolve(rows) };
  },
  useClockRules: () => ({ rules: null }),
}));
vi.mock('../AgoraNav', () => ({ AgoraNav: () => null }));
const { BanksScreen } = await import('./Banks');

const bank = (extra = {}) => ({
  id: 'b1',
  city_id: 'c1',
  house_id: 'h2',
  name: 'Trapeza',
  deposit_rate_bps: 300,
  loan_rate_bps: 900,
  ...extra,
});
const plain = (node: HTMLElement | null) => node?.textContent?.replace(/\p{Zs}/gu, ' ');

async function show(lng: 'fr' | 'en' = 'fr') {
  const instance = i18next.createInstance();
  await instance.use(initReactI18next).init({
    resources: { fr: { translation: fr }, en: { translation: en } },
    lng,
    interpolation: { escapeValue: false },
  });
  const house = {
    id: 'h1',
    name: 'Test',
    cityId: 'c1',
    accessToken: 'jeton',
    cityName: 'Kallistè',
  };
  return render(
    <I18nextProvider i18n={instance}>
      <HouseProvider
        value={{
          ...house,
          cityNames: { c1: 'Kallistè', c2: 'Théra' },
          citizenshipStatus: 'citizen',
        }}
      >
        <BanksScreen />
      </HouseProvider>
    </I18nextProvider>,
  );
}

beforeEach(() => {
  state.views = {
    banks: [
      bank(),
      bank({ id: 'b3', city_id: 'c2', name: 'Autre', deposit_rate_bps: 150 }),
      bank({ id: 'b9', house_id: 'h1', name: 'Mienne' }),
    ],
    my_deposits: [{ id: 'd1', bank_id: 'b1', balance: 600 }],
  };
});
afterEach(cleanup);

describe('écran Banques (#733)', () => {
  it('range les banques par cité, avec leurs taux affichés et mon dépôt', async () => {
    await show();
    const first = within(document.querySelector('[data-bank="b1"]') as HTMLElement);
    expect(first.getByRole('heading', { name: 'Trapeza' })).toBeTruthy();
    expect(plain(first.getByText('Taux de dépôt', { selector: 'dt' }).closest('div'))).toContain(
      '3 % l’an'.replace('’', "'"),
    );
    expect(plain(first.getByText('Votre dépôt', { selector: 'dt' }).closest('div'))).toContain(
      '100 drachmes',
    );
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual([
      'Kallistè',
      'Théra',
    ]);
    // Sa propre banque : pas de dépôt, un rappel.
    const own = within(document.querySelector('[data-bank="b9"]') as HTMLElement);
    expect(own.getByText('Votre banque')).toBeTruthy();
    expect(own.queryByRole('button')).toBeNull();
  });

  it('dit qu’aucune banque n’est fondée, mais pas quand la lecture échoue', async () => {
    state.views['banks'] = [];
    await show();
    expect(screen.getByText("Aucune banque n'est fondée dans ce monde.")).toBeTruthy();
    cleanup();
    state.views['banks'] = null;
    await show();
    expect(screen.queryByText("Aucune banque n'est fondée dans ce monde.")).toBeNull();
    expect(screen.getByRole('button', { name: 'Réessayer' })).toBeTruthy();
  });
});
