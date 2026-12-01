// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HouseProvider } from '../house';
import fr from '../locales/fr.json';

// Offres de prêt reçues (#733) : lectures simulées vue par vue.
const state = vi.hoisted(() => ({ views: {} as Record<string, unknown[] | null> }));
vi.mock('../data', () => ({
  useRows: (view: string) => {
    const rows = view in state.views ? (state.views[view] ?? null) : [];
    return { rows, failed: rows === null, reload: () => Promise.resolve(rows) };
  },
}));
const { LoanOffers } = await import('./LoanOffers');

const offer = (extra = {}) => ({
  id: 'o1',
  bank_name: 'Trapeza',
  bank_city_id: 'c2',
  principal: 600,
  rate_bps: 800,
  term_days: 10,
  interest: 14,
  collateral_kind: 'stock',
  collateral_city_id: 'c1',
  collateral_good_id: 'wheat',
  collateral_quantity: 40,
  collateral_property_id: null,
  collateral_ship_id: null,
  collateral_to_city_id: null,
  status: 'open',
  created_at: '2999-01-01T00:00:00+00:00',
  ...extra,
});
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
        value={{
          ...house,
          cityNames: { c1: 'Kallistè', c2: 'Théra' },
          citizenshipStatus: 'citizen',
        }}
      >
        <LoanOffers />
      </HouseProvider>
    </I18nextProvider>,
  );
}

beforeEach(() => {
  state.views = {
    my_loan_offers: [offer()],
    my_properties: [
      {
        id: 'p1',
        city_id: 'c1',
        size_id: 'house',
        lot: 3,
        condition: 10_000,
        upkeep_unpaid_since: null,
      },
    ],
  };
});
afterEach(cleanup);

describe('offres de prêt reçues (#733)', () => {
  it('montre le principal, le taux, la durée, l’intérêt fixé et la garantie', async () => {
    await show();
    const card = within(document.querySelector('[data-offer="o1"]') as HTMLElement);
    expect(card.getByRole('heading', { name: 'Trapeza, Théra' })).toBeTruthy();
    expect(plain(card.getByText(/à 8 % l'an pendant 10 jours de jeu/))).toContain('100 drachmes');
    expect(card.getByText(/40 Blé de votre stock à Kallistè/)).toBeTruthy();
  });

  it('nomme le logement gagé et ne propose pas d’accepter un prêt maritime', async () => {
    state.views['my_loan_offers'] = [
      offer({
        collateral_kind: 'property',
        collateral_city_id: null,
        collateral_good_id: null,
        collateral_quantity: null,
        collateral_property_id: 'p1',
      }),
      offer({
        id: 'o2',
        collateral_kind: 'voyage',
        collateral_good_id: null,
        collateral_quantity: null,
        collateral_ship_id: 's1',
        collateral_to_city_id: 'c2',
      }),
    ];
    await show();
    const maritime = within(document.querySelector('[data-offer="o2"]') as HTMLElement);
    expect(maritime.getByText('Prêt maritime')).toBeTruthy();
    expect(maritime.getByText(/s'accepte au départ du navire/)).toBeTruthy();
    expect(maritime.queryByRole('button')).toBeNull();
    const home = within(document.querySelector('[data-offer="o1"]') as HTMLElement);
    expect(home.getByText(/n° 3, Kallistè/)).toBeTruthy();
  });

  it('ne prend pas une lecture en échec pour une absence d’offre', async () => {
    state.views['my_loan_offers'] = null;
    await show();
    expect(screen.queryByText('Aucune offre de prêt ne vous attend.')).toBeNull();
    expect(screen.getByRole('button', { name: 'Réessayer' })).toBeTruthy();
  });
});
