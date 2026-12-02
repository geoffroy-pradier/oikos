// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConflictRules } from '../conflicts';
import { HouseProvider } from '../house';
import en from '../locales/en.json';
import fr from '../locales/fr.json';

// Feuille de contribution à un conflit (#1297) : lectures et commande espionnées, feuille rendue seule.
const CONFLICT = '3f2b8c1e-0d4a-4b7e-9a51-6c2d7e8f9a10';
const state = vi.hoisted(() => ({
  views: {} as Record<string, unknown[] | null>,
  reload: vi.fn(() => Promise.resolve(null)),
  contribute: vi.fn(),
}));
vi.mock('../data', () => ({
  useRows: (view: string) => {
    const rows = view in state.views ? (state.views[view] ?? null) : [];
    return { rows, failed: rows === null, reload: state.reload };
  },
}));
vi.mock('../api', () => ({ contributeToConflict: state.contribute }));
const { ContributionSheet } = await import('./ContributionSheet');

const rules: ConflictRules = { tributeShareBps: 500, honorGain: 40, supplies: [] };
const plain = (node: HTMLElement | null) => node?.textContent?.replace(/\p{Zs}/gu, ' ');
const callbacks = {
  onClose: vi.fn(),
  onContributed: vi.fn((_message: string) => Promise.resolve()),
  onRefused: vi.fn(() => Promise.resolve()),
};

async function show(language: 'fr' | 'en' = 'fr') {
  const instance = i18next.createInstance();
  await instance.use(initReactI18next).init({
    resources: { fr: { translation: fr }, en: { translation: en } },
    lng: language,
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
        value={{ ...house, cityNames: { c1: 'Kallistè' }, citizenshipStatus: 'citizen' }}
      >
        <ContributionSheet
          conflictId={CONFLICT}
          kindName="Embargo"
          rules={rules}
          open
          {...callbacks}
        />
      </HouseProvider>
    </I18nextProvider>,
  );
  const name = language === 'fr' ? 'Contribuer au conflit' : 'Contribute to the conflict';
  return within(screen.getByRole('dialog', { name }));
}
const next = () => fireEvent.click(screen.getByRole('button', { name: /^(Continuer|Continue)$/ }));
const continueButton = () =>
  screen.getByRole('button', { name: /^(Continuer|Continue)$/ }) as HTMLButtonElement;

beforeEach(() => {
  state.views = { my_treasury: [{ balance: 1000 }] };
  state.reload.mockClear();
  state.contribute.mockReset();
  state.contribute.mockResolvedValue({ ok: true, replayed: false, data: { valueOboles: 100 } });
  for (const callback of Object.values(callbacks)) callback.mockClear();
});
afterEach(cleanup);

describe('feuille de contribution, monnaie (#1297)', () => {
  it('monnaie bornée par la trésorerie, récapitulatif, puis la valeur vue est envoyée', async () => {
    const sheet = await show();
    expect(plain(sheet.getByText(/^De 0 à /))).toContain('De 0 à 1 000 oboles');
    fireEvent.change(sheet.getByLabelText(/^Oboles à verser/), { target: { value: '100' } });
    next();
    expect([...sheet.getAllByRole('definition')].map((dd) => plain(dd))).toEqual([
      '16 drachmes 4 oboles',
      '16 drachmes 4 oboles',
      '+40',
    ]);
    expect(sheet.getByText(/secret/)).toBeTruthy();
    fireEvent.click(sheet.getByRole('button', { name: /^Verser 16 drachmes 4 oboles$/ }));
    await waitFor(() => expect(callbacks.onContributed).toHaveBeenCalledTimes(1));
    expect(state.contribute.mock.calls[0]?.slice(0, 2)).toEqual([
      {
        conflictId: CONFLICT,
        oboles: 100,
        supplies: [],
        galleyShipIds: [],
        expectedValueOboles: 100,
      },
      'jeton',
    ]);
    expect(callbacks.onClose).toHaveBeenCalledTimes(1);
    expect(
      plain({ textContent: String(callbacks.onContributed.mock.calls[0]?.[0]) } as HTMLElement),
    ).toBe('Contribution versée : 16 drachmes 4 oboles pour votre camp.');
  });

  it('plus d’oboles que la trésorerie : l’erreur est dite, rien n’avance', async () => {
    const sheet = await show();
    fireEvent.change(sheet.getByLabelText(/^Oboles à verser/), { target: { value: '1001' } });
    const field = sheet.getByLabelText(/^Oboles à verser/);
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(
      plain(
        document.getElementById(field.getAttribute('aria-describedby')?.split(' ').pop() ?? ''),
      ),
    ).toContain('dépasse votre trésorerie');
    expect(continueButton().disabled).toBe(true);
  });

  it.each(['1,5', '-3', '12abc'])(
    'la saisie « %s » n’est pas un entier positif : champ invalide, Continuer inactif, erreur dite',
    async (typed) => {
      const sheet = await show();
      const field = sheet.getByLabelText(/^Oboles à verser/);
      fireEvent.change(field, { target: { value: typed } });
      expect(field.getAttribute('aria-invalid')).toBe('true');
      expect(sheet.getByText(/nombre entier positif/)).toBeTruthy();
      expect(continueButton().disabled).toBe(true);
    },
  );

  it('sans rien saisir, le récapitulatif le dit et la confirmation reste inactive', async () => {
    const sheet = await show();
    next();
    expect(sheet.getByText(/Il n'y a rien à verser/)).toBeTruthy();
    expect((sheet.getByRole('button', { name: /^Verser / }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect(state.contribute).not.toHaveBeenCalled();
  });
});
