// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HouseProvider } from '../house';
import en from '../locales/en.json';
import fr from '../locales/fr.json';

// Écran Banques (#733) : lectures simulées vue par vue, commandes espionnées.
const state = vi.hoisted(() => ({ views: {} as Record<string, unknown[] | null> }));
const api = vi.hoisted(() => ({ depositToBank: vi.fn(), withdrawFromBank: vi.fn() }));
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to }: { children: React.ReactNode; to?: string }) => (
    <a href={to}>{children}</a>
  ),
}));
vi.mock('../api', () => api);
vi.mock('../data', () => ({
  useRows: (view: string) => {
    const rows = view in state.views ? (state.views[view] ?? null) : [];
    return { rows, failed: rows === null, reload: () => Promise.resolve(rows) };
  },
  useClockRules: () => ({ rules: null }),
}));
vi.mock('../AgoraNav', () => ({ AgoraNav: () => null }));
vi.mock('../supabase', () => ({ supabase: {} }));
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
  api.depositToBank.mockReset();
  api.withdrawFromBank.mockReset();
  state.views = {
    banks: [
      bank(),
      bank({ id: 'b3', city_id: 'c2', name: 'Autre', deposit_rate_bps: 150 }),
      bank({ id: 'b9', house_id: 'h1', name: 'Mienne' }),
    ],
    my_deposits: [{ id: 'd1', bank_id: 'b1', balance: 600, coverage_bps: 6_663 }],
    my_balance_sheet: [{ treasury: 1200, escrow: 0, stock_value: 0, unpriced_stocks: 0 }],
  };
});
afterEach(cleanup);
const next = () => fireEvent.click(screen.getByRole('button', { name: /^(Continuer|Continue)$/ }));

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
    // La couverture de la banque où je dépose (#1402), et d'aucune autre.
    expect(
      plain(first.getByText('Couverture des dépôts', { selector: 'dt' }).closest('div')),
    ).toContain('66,63 %');
    const other = within(document.querySelector('[data-bank="b3"]') as HTMLElement);
    expect(other.queryByText('Couverture des dépôts')).toBeNull();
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
    // Le geste qui remplit la liste (#1475).
    expect(screen.getByText(/Fondez la première avec/)).toBeTruthy();
    cleanup();
    state.views['banks'] = null;
    await show();
    expect(screen.queryByText("Aucune banque n'est fondée dans ce monde.")).toBeNull();
    expect(screen.getByRole('button', { name: 'Réessayer' })).toBeTruthy();
  });

  it('dépose par étapes au taux vu, puis annonce le solde', async () => {
    api.depositToBank.mockResolvedValue({ ok: true, data: { balance: 900 }, replayed: false });
    await show();
    fireEvent.click(screen.getByRole('button', { name: /^Déposer\s: Trapeza$/ }));
    const sheet = within(screen.getByRole('dialog', { name: 'Déposer dans une banque' }));
    expect(sheet.getByText(/^De 1 à 1\s200 oboles$/)).toBeTruthy();
    fireEvent.change(sheet.getByLabelText(/^Montant déposé/), { target: { value: '300' } });
    next();
    fireEvent.click(sheet.getByRole('button', { name: 'Déposer 50 drachmes' }));
    await waitFor(() =>
      expect(api.depositToBank).toHaveBeenCalledWith(
        { bankId: 'b1', amount: 300, expectedRateBps: 300 },
        'jeton',
        expect.any(String),
      ),
    );
    await waitFor(() =>
      expect(plain(screen.getByRole('status'))).toContain('Dépôt de 50 drachmes à Trapeza'),
    );
  });

  it('retire, et dit qu’un coffre à sec refuse le retrait sans fermer la feuille', async () => {
    api.withdrawFromBank.mockResolvedValue({
      ok: false,
      error: { code: 'VAULT_SHORT', message: 'x' },
    });
    await show();
    fireEvent.click(screen.getByRole('button', { name: /^Retirer\s: Trapeza$/ }));
    const sheet = within(screen.getByRole('dialog', { name: "Retirer d'une banque" }));
    fireEvent.click(sheet.getByRole('button', { name: 'Tout' }));
    next();
    fireEvent.click(sheet.getByRole('button', { name: 'Retirer 100 drachmes' }));
    await waitFor(() =>
      expect(sheet.getByRole('alert').textContent).toContain(
        'Le coffre de cette banque ne couvre pas',
      ),
    );
    expect(api.withdrawFromBank).toHaveBeenCalledWith(
      { bankId: 'b1', amount: 600 },
      'jeton',
      expect.any(String),
    );
    expect(screen.getByRole('dialog', { name: "Retirer d'une banque" })).toBeTruthy();
  });

  it('un taux changé est refusé avec son propre texte, et le retrait n’est pas proposé sans solde', async () => {
    state.views['my_deposits'] = [];
    api.depositToBank.mockResolvedValue({
      ok: false,
      error: { code: 'RATE_CHANGED', message: 'x' },
    });
    await show('en');
    expect(screen.queryByRole('button', { name: /^Withdraw/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^Deposit:\sTrapeza$/ }));
    const sheet = within(screen.getByRole('dialog', { name: 'Deposit in a bank' }));
    fireEvent.change(sheet.getByLabelText(/^Amount deposited/), { target: { value: '60' } });
    next();
    fireEvent.click(sheet.getByRole('button', { name: /^Deposit/ }));
    await waitFor(() =>
      expect(sheet.getByRole('alert').textContent).toContain('deposit rate has changed'),
    );
  });

  it('rejoue la même saisie sous la même clé après une réponse perdue', async () => {
    api.depositToBank
      .mockResolvedValueOnce({ ok: false, error: { code: 'INTERNAL', message: 'x' } })
      .mockResolvedValue({ ok: true, replayed: false, data: { balance: 900 } });
    await show();
    fireEvent.click(screen.getByRole('button', { name: /^Déposer\s: Trapeza$/ }));
    const sheet = within(screen.getByRole('dialog', { name: 'Déposer dans une banque' }));
    fireEvent.change(sheet.getByLabelText(/^Montant déposé/), { target: { value: '300' } });
    next();
    const confirm = sheet.getByRole('button', { name: 'Déposer 50 drachmes' });
    fireEvent.click(confirm);
    await waitFor(() => expect(api.depositToBank).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(sheet.getByRole('alert').textContent).not.toBe(''));
    fireEvent.click(sheet.getByRole('button', { name: 'Déposer 50 drachmes' }));
    await waitFor(() => expect(api.depositToBank).toHaveBeenCalledTimes(2));
    const [first, second] = api.depositToBank.mock.calls as [unknown, string, string][];
    expect(second?.[0]).toEqual(first?.[0]);
    expect(second?.[2]).toBe(first?.[2]);
  });
});
