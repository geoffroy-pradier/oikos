// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HouseProvider } from '../house';
import fr from '../locales/fr.json';

// Banque de la maison (#733) : lectures simulées vue par vue, fondation espionnée.
const state = vi.hoisted(() => ({ views: {} as Record<string, unknown[] | null> }));
const api = vi.hoisted(() => ({ foundBank: vi.fn() }));
vi.mock('../api', () => api);
vi.mock('../supabase', () => ({ supabase: {} }));
vi.mock('../data', () => ({
  useRows: (view: string) => {
    const rows = view in state.views ? (state.views[view] ?? null) : [];
    return { rows, failed: rows === null, reload: () => Promise.resolve(rows) };
  },
}));
const { MyBank } = await import('./MyBank');

const RULES = {
  charter_fee_oboles: 600,
  min_capital_oboles: 6000,
  reserve_ratio_bps: 2000,
  deposit_rate_min_bps: 100,
  deposit_rate_max_bps: 500,
  loan_rate_min_bps: 400,
  loan_rate_max_bps: 1500,
};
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
const onDone = vi.fn((_message: string) => Promise.resolve());
const onChanged = vi.fn(() => Promise.resolve());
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
        <MyBank onDone={onDone} onChanged={onChanged} />
      </HouseProvider>
    </I18nextProvider>,
  );
}
const next = () => fireEvent.click(screen.getByRole('button', { name: 'Continuer' }));

beforeEach(() => {
  api.foundBank.mockReset();
  onDone.mockClear();
  state.views = {
    my_bank: [],
    bank_rules: [RULES],
    my_balance_sheet: [{ treasury: 9000, escrow: 0, stock_value: 0, unpriced_stocks: 0 }],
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
    expect(screen.getByRole('button', { name: 'Offrir un prêt' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Fonder une banque' })).toBeNull();
  });

  it('dit la fondation fermée sans règles, et ne confond pas une lecture en échec avec l’absence de banque', async () => {
    state.views['bank_rules'] = [];
    await show();
    expect(screen.getByText(/La fondation de banques est fermée/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Fonder une banque' })).toBeNull();
    cleanup();
    state.views['my_bank'] = null;
    await show();
    expect(screen.queryByText(/n'a pas de banque/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Réessayer' })).toBeTruthy();
  });

  it('fonde par étapes : nom, capital borné par le droit et la trésorerie, droit vu envoyé', async () => {
    api.foundBank.mockResolvedValue({
      ok: true,
      replayed: false,
      data: { name: 'Trapeza', capital: 6600 },
    });
    await show();
    fireEvent.click(screen.getByRole('button', { name: 'Fonder une banque' }));
    const sheet = within(screen.getByRole('dialog', { name: 'Fonder une banque' }));
    fireEvent.change(sheet.getByLabelText('Nom de la banque'), { target: { value: 'Tr' } });
    expect(sheet.getByText(/Le nom doit faire de 3 à 24 caractères/)).toBeTruthy();
    expect((sheet.getByRole('button', { name: 'Continuer' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    fireEvent.change(sheet.getByLabelText('Nom de la banque'), { target: { value: ' Trapeza ' } });
    next();
    expect(sheet.getByText(/^De 6\s000 à 8\s400 oboles, après le droit$/)).toBeTruthy();
    fireEvent.change(sheet.getByLabelText(/^Capital versé/), { target: { value: '9000' } });
    expect((sheet.getByRole('button', { name: 'Continuer' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    fireEvent.change(sheet.getByLabelText(/^Capital versé/), { target: { value: '6600' } });
    next();
    expect(plain(sheet.getByText('Total payé', { selector: 'dt' }).closest('div'))).toContain(
      '1 200 drachmes',
    );
    fireEvent.click(sheet.getByRole('button', { name: 'Fonder Trapeza' }));
    await waitFor(() =>
      expect(api.foundBank).toHaveBeenCalledWith(
        { name: 'Trapeza', capital: 6600, expectedCharterFee: 600 },
        'jeton',
        expect.any(String),
      ),
    );
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(onChanged).toHaveBeenCalled();
  });

  it('dit un droit changé ou un nom pris, feuille ouverte', async () => {
    api.foundBank.mockResolvedValue({ ok: false, error: { code: 'NAME_TAKEN', message: 'x' } });
    await show();
    fireEvent.click(screen.getByRole('button', { name: 'Fonder une banque' }));
    const sheet = within(screen.getByRole('dialog', { name: 'Fonder une banque' }));
    fireEvent.change(sheet.getByLabelText('Nom de la banque'), { target: { value: 'Trapeza' } });
    next();
    fireEvent.change(sheet.getByLabelText(/^Capital versé/), { target: { value: '6000' } });
    next();
    fireEvent.click(sheet.getByRole('button', { name: 'Fonder Trapeza' }));
    await waitFor(() =>
      expect(sheet.getByRole('alert').textContent).toContain('porte déjà ce nom'),
    );
    expect(onDone).not.toHaveBeenCalled();
  });

  it('refuse de fonder quand la trésorerie ne couvre pas le capital minimal', async () => {
    state.views['my_balance_sheet'] = [
      { treasury: 3000, escrow: 0, stock_value: 0, unpriced_stocks: 0 },
    ];
    await show();
    fireEvent.click(screen.getByRole('button', { name: 'Fonder une banque' }));
    const sheet = within(screen.getByRole('dialog', { name: 'Fonder une banque' }));
    fireEvent.change(sheet.getByLabelText('Nom de la banque'), { target: { value: 'Trapeza' } });
    next();
    expect(sheet.getByText(/ne couvre pas le droit et le capital minimal/)).toBeTruthy();
    expect((sheet.getByRole('button', { name: 'Continuer' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });
});
