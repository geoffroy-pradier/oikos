// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HouseProvider } from '../house';
import en from '../locales/en.json';
import fr from '../locales/fr.json';

// Écran Marchands (#747) : lectures simulées vue par vue.
const state = vi.hoisted(() => ({
  views: {} as Record<string, unknown[] | null>,
  bumps: new Set<() => void>(),
}));
const api = vi.hoisted(() => ({ tradeWithMerchant: vi.fn(), counterMerchant: vi.fn() }));
vi.mock('../api', () => api);
vi.mock('../data', async () => {
  const { useEffect, useReducer } = await import('react');
  return {
    // Les lectures changées en cours de test se relisent au rendu que `bump` provoque.
    useRows: (view: string) => {
      const [, bump] = useReducer((count: number) => count + 1, 0);
      useEffect(() => {
        state.bumps.add(bump);
        return () => void state.bumps.delete(bump);
      }, []);
      const rows = view in state.views ? (state.views[view] ?? null) : [];
      return { rows, failed: rows === null, reload: () => Promise.resolve(rows) };
    },
    useClockRules: () => ({ rules: null }),
    // Configuration initiale : dialogue coupé, trois tours par jour (#1233).
    useMerchantNegotiationRules: () => ({
      rules: { dialogueOpen: false, roundsPerDay: 3 },
      failed: false,
      reload: () => Promise.resolve(),
    }),
  };
});
vi.mock('../AgoraNav', () => ({ AgoraNav: () => null }));
vi.mock('../supabase', () => ({ supabase: {} }));
const { MerchantsScreen } = await import('./Merchants');

const OFFER = '01900000-0000-7000-8000-0000000000a1';
const offer = (extra = {}) => ({
  id: OFFER,
  visit_id: 'v1',
  model: 'phoenician',
  city_id: 'c1',
  ends_at: '2999-01-03T10:00:00+00:00',
  good_id: 'olive_oil',
  side: 'buy',
  price_oboles: 13,
  quantity: 100,
  remaining: 60,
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
  const element = (
    <I18nextProvider i18n={instance}>
      <HouseProvider
        value={{
          id: 'h1',
          name: 'Test',
          cityId: 'c1',
          accessToken: 'jeton',
          cityName: 'Kallistè',
          cityNames: { c1: 'Kallistè', c2: 'Théra' },
          citizenshipStatus: 'citizen',
        }}
      >
        <MerchantsScreen />
      </HouseProvider>
    </I18nextProvider>
  );
  return render(element);
}

beforeEach(() => {
  api.tradeWithMerchant.mockReset();
  api.counterMerchant.mockReset();
  state.views = {
    my_inventories: [
      { city_id: 'c1', good_id: 'olive_oil', quantity: 30, reserved: 5 },
      { city_id: 'c2', good_id: 'olive_oil', quantity: 99, reserved: 0 },
    ],
    my_balance_sheet: [{ treasury: 600, escrow: 0, stock_value: 0, unpriced_stocks: 0 }],
    merchant_offers: [
      offer(),
      offer({
        id: 'o2',
        good_id: 'tin',
        side: 'sell',
        price_oboles: 30,
        remaining: 0,
        quantity: 50,
      }),
      offer({
        id: 'o3',
        visit_id: 'v2',
        city_id: 'c2',
        good_id: 'wheat',
        side: 'sell',
        quantity: 20,
        remaining: 20,
      }),
    ],
  };
});
afterEach(cleanup);

describe('écran Marchands (#747)', () => {
  it('range les escales par cité, avec le prix par unité et ce qui reste de chaque offre', async () => {
    await show();
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual([
      'Kallistè',
      'Théra',
    ]);
    const oil = within(document.querySelector(`[data-offer="${OFFER}"]`) as HTMLElement);
    expect(oil.getByRole('heading', { name: /Huile d.olive/ })).toBeTruthy();
    expect(oil.getByText('Il achète')).toBeTruthy();
    expect(plain(oil.getByText('Prix affiché').closest('div'))).toContain(
      "2 drachmes 1 obole l'unité",
    );
    expect(plain(oil.getByText('Reste').closest('div'))).toContain('60 sur 100');
    // Offre épuisée : dite, jamais « 0 sur 50 ».
    const tin = within(document.querySelector('[data-offer="o2"]') as HTMLElement);
    expect(tin.getByText('Épuisée')).toBeTruthy();
    expect(tin.getByText('Il vend')).toBeTruthy();
    expect(screen.getAllByText('Marchand phénicien')).toHaveLength(2);
  });

  it('se lit en anglais', async () => {
    await show('en');
    expect(screen.getByRole('heading', { name: 'Merchants in port' })).toBeTruthy();
    const oil = within(document.querySelector(`[data-offer="${OFFER}"]`) as HTMLElement);
    expect(plain(oil.getByText('Left').closest('div'))).toContain('60 of 100');
    expect(oil.getByText('Buys')).toBeTruthy();
  });

  it('dit qu’aucun marchand n’est en escale, mais pas quand la lecture échoue ou est illisible', async () => {
    state.views['merchant_offers'] = [];
    await show();
    expect(screen.getByText("Aucun marchand n'est en escale pour l'instant.")).toBeTruthy();
    cleanup();
    for (const rows of [null, [offer({ price_oboles: 'x' })]]) {
      state.views['merchant_offers'] = rows;
      await show();
      expect(screen.queryByText("Aucun marchand n'est en escale pour l'instant.")).toBeNull();
      expect(screen.getByRole('button', { name: 'Réessayer' })).toBeTruthy();
      cleanup();
    }
  });

  it('vend au prix affiché depuis le stock libre de la cité de l’escale, puis annonce le marché', async () => {
    api.tradeWithMerchant.mockResolvedValue({ ok: true, replayed: false, data: { oboles: 65 } });
    await show();
    // Offre épuisée : pas de bouton.
    const tin = within(document.querySelector('[data-offer="o2"]') as HTMLElement);
    expect(tin.queryByRole('button')).toBeNull();
    const oil = within(document.querySelector(`[data-offer="${OFFER}"]`) as HTMLElement);
    fireEvent.click(oil.getByRole('button', { name: /^Vendre\s: Huile d'olive$/ }));
    const sheet = within(screen.getByRole('dialog', { name: 'Vendre au marchand' }));
    // 30 - 5 réservés, en ignorant le stock de l'autre cité.
    expect(sheet.getByText(/^De 1 à 25$/)).toBeTruthy();
    fireEvent.change(sheet.getByLabelText(/^Quantité vendue/), { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Continuer' }));
    fireEvent.click(sheet.getByRole('button', { name: /^Vendre pour/ }));
    await waitFor(() =>
      expect(api.tradeWithMerchant).toHaveBeenCalledWith(
        { offerId: OFFER, quantity: 5, expectedPriceOboles: 13 },
        'jeton',
        expect.any(String),
      ),
    );
    await waitFor(() => expect(plain(screen.getByRole('status'))).toContain('Marché conclu : 5'));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('un stock illisible ne borne pas la feuille : l’API juge', async () => {
    state.views['my_inventories'] = [{ city_id: 'c1' }];
    await show();
    const oil = within(document.querySelector(`[data-offer="${OFFER}"]`) as HTMLElement);
    fireEvent.click(oil.getByRole('button', { name: /^Vendre/ }));
    expect(screen.getByRole('dialog').textContent).toContain('De 1 à 60');
  });

  it('négocie depuis une offre, et annonce le marché conclu à l’écran, la feuille fermée', async () => {
    api.counterMerchant.mockResolvedValue({
      ok: true,
      replayed: false,
      data: { outcome: 'accepted', nextPriceOboles: null, roundsLeft: 2, trade: { oboles: 100 } },
    });
    await show();
    const tin = within(document.querySelector('[data-offer="o2"]') as HTMLElement);
    expect(tin.queryByRole('button', { name: /^Négocier/ })).toBeNull();
    const oil = within(document.querySelector(`[data-offer="${OFFER}"]`) as HTMLElement);
    fireEvent.click(oil.getByRole('button', { name: /^Négocier\s: Huile d'olive$/ }));
    const sheet = within(screen.getByRole('dialog', { name: 'Négocier avec le marchand' }));
    // Dès l'ouverture : les tours du jour, et pas de champ de dialogue tant que l'usage est coupé (#1233).
    expect(sheet.getByText("Il vous reste 3 tours aujourd'hui sur cette offre.")).toBeTruthy();
    expect(sheet.queryByText('Écrire au marchand')).toBeNull();
    fireEvent.change(sheet.getByLabelText(/^Quantité vendue/), { target: { value: '5' } });
    fireEvent.change(sheet.getByLabelText(/^Prix proposé par unité/), { target: { value: '20' } });
    fireEvent.click(screen.getByRole('button', { name: 'Continuer' }));
    fireEvent.click(sheet.getByRole('button', { name: /^Proposer/ }));
    await waitFor(() =>
      expect(api.counterMerchant).toHaveBeenCalledWith(
        { offerId: OFFER, quantity: 5, priceOboles: 20 },
        'jeton',
        expect.any(String),
      ),
    );
    await waitFor(() =>
      expect(plain(screen.getByRole('status'))).toContain('Marché conclu, et que les dieux'),
    );
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('dit que l’escale a pris la mer quand elle disparaît pendant qu’une feuille est ouverte', async () => {
    await show();
    const oil = within(document.querySelector(`[data-offer="${OFFER}"]`) as HTMLElement);
    fireEvent.click(oil.getByRole('button', { name: /^Vendre/ }));
    expect(screen.getByRole('dialog')).toBeTruthy();
    state.views['merchant_offers'] = [];
    act(() => state.bumps.forEach((bump) => bump()));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(plain(screen.getByRole('status'))).toContain('Ce marchand a quitté le port');
  });
});
