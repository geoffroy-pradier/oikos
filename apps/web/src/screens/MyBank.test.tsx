// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HouseProvider } from '../house';
import fr from '../locales/fr.json';

// Banque de la maison (#733) : lectures simulées vue par vue, .
const state = vi.hoisted(() => ({ views: {} as Record<string, unknown[] | null> }));
vi.mock('../data', () => ({
  useRows: (view: string) => {
    const rows = view in state.views ? (state.views[view] ?? null) : [];
    return { rows, failed: rows === null, reload: () => Promise.resolve(rows) };
  },
}));
const { MyBank } = await import('./MyBank');

const MINE = {
  id: 'b1',
  name: 'Trapeza',
  deposit_rate_bps: 100,
  loan_rate_bps: 400,
  vault: 7200,
  required_reserve: 6000,
  deposits: 1200,
  depositors: 2,
  loans: 600,
};
const plain = (node: HTMLElement | null) => node?.textContent?.replace(/\p{Zs}/gu, ' ');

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
  return render(
    <I18nextProvider i18n={instance}>
      <HouseProvider
        value={{ ...house, cityNames: { c1: 'Kallistè' }, citizenshipStatus: 'citizen' }}
      >
        <MyBank onDone={async () => undefined} onChanged={async () => undefined} />
      </HouseProvider>
    </I18nextProvider>,
  );
}

beforeEach(() => {
  state.views = {
    my_bank: [],
  };
});
afterEach(cleanup);

describe('banque de la maison (#733)', () => {
  it('montre le coffre, la réserve exigée, les dépôts dus, les prêts et les taux affichés', async () => {
    state.views['my_bank'] = [MINE];
    await show();
    const stat = (label: string) =>
      plain(screen.getByText(label, { selector: 'dt' }).closest('div'));
    expect(stat('Coffre')).toContain('1 200 drachmes');
    expect(stat('Réserve exigée')).toContain('1 000 drachmes');
    expect(stat('Dépôts dus')).toContain('200 drachmes');
    expect(stat('Dépôts dus')).toContain('2 déposants');
    expect(stat('Prêts en cours')).toContain('100 drachmes');
    expect(stat('Taux de dépôt')).toContain('1 %');
    expect(stat('Taux de prêt')).toContain('4 %');
  });

  it('dit l’absence de banque, mais pas quand la lecture échoue', async () => {
    await show();
    expect(screen.getByText(/n'a pas de banque/)).toBeTruthy();
    cleanup();
    state.views['my_bank'] = null;
    await show();
    expect(screen.queryByText(/n'a pas de banque/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Réessayer' })).toBeTruthy();
  });
});
