// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HouseProvider } from '../house';
import fr from '../locales/fr.json';

// Offres de prêt reçues (#733) : lectures simulées vue par vue, acceptation espionnée.
const state = vi.hoisted(() => ({ views: {} as Record<string, unknown[] | null> }));
const api = vi.hoisted(() => ({ acceptLoanOffer: vi.fn() }));
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to }: { children: React.ReactNode; to?: string }) => (
    <a href={to}>{children}</a>
  ),
}));
vi.mock('../api', () => api);
vi.mock('../data', async () => {
  const { useReducer } = await import('react');
  return {
    useRows: (view: string) => {
      const [, render] = useReducer((count: number) => count + 1, 0);
      const rows = view in state.views ? (state.views[view] ?? null) : [];
      // Une relecture rend ce que la vue contient alors, et redessine l'écran.
      return {
        rows,
        failed: rows === null,
        reload: () => {
          render();
          return Promise.resolve(view in state.views ? state.views[view] : []);
        },
      };
    },
  };
});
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
const onDone = vi.fn((_message: string) => Promise.resolve());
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
        <LoanOffers onDone={onDone} />
      </HouseProvider>
    </I18nextProvider>,
  );
}

beforeEach(() => {
  api.acceptLoanOffer.mockReset();
  onDone.mockClear();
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

  it('dit d’un logement qui n’est pas à la maison que l’offre ne peut être acceptée (#1173)', async () => {
    state.views['my_loan_offers'] = [
      offer({
        collateral_kind: 'property',
        collateral_city_id: null,
        collateral_good_id: null,
        collateral_quantity: null,
        collateral_property_id: 'p9',
      }),
    ];
    state.views['city_properties'] = [
      { id: 'p9', city_id: 'c2', size_id: 'townhouse', lot: 9, for_sale: false },
    ];
    await show();
    const card = within(document.querySelector('[data-offer="o1"]') as HTMLElement);
    expect(
      card.getByText(/Maison de ville n° 9, Théra, qui n'est pas à vous : cette offre ne peut/),
    ).toBeTruthy();
  });

  it('accepte au montant vu, avec les conditions et la garantie de l’offre', async () => {
    api.acceptLoanOffer.mockResolvedValue({
      ok: true,
      replayed: false,
      data: { principal: 600, outstanding: 614, dueAt: '2999-01-11T04:00:00+00:00' },
    });
    await show();
    fireEvent.click(screen.getByRole('button', { name: "Accepter l'offre de Trapeza" }));
    const sheet = within(screen.getByRole('dialog', { name: 'Accepter une offre de prêt' }));
    expect(plain(sheet.getByText('À rembourser', { selector: 'dt' }).closest('div'))).toContain(
      '102 drachmes 2 oboles',
    );
    fireEvent.click(sheet.getByRole('button', { name: 'Emprunter 100 drachmes' }));
    await waitFor(() =>
      expect(api.acceptLoanOffer).toHaveBeenCalledWith(
        {
          offerId: 'o1',
          principal: 600,
          rateBps: 800,
          termDays: 10,
          collateral: { kind: 'stock', cityId: 'c1', goodId: 'wheat', quantity: 40 },
        },
        'jeton',
        expect.any(String),
      ),
    );
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(plain({ textContent: onDone.mock.calls[0]?.[0] } as HTMLElement)).toContain(
      'Prêt accordé : 100 drachmes',
    );
  });

  it('garde la feuille ouverte et dit des conditions changées', async () => {
    api.acceptLoanOffer.mockResolvedValue({
      ok: false,
      error: { code: 'TERMS_CHANGED', message: 'x' },
    });
    await show();
    fireEvent.click(screen.getByRole('button', { name: "Accepter l'offre de Trapeza" }));
    const sheet = within(screen.getByRole('dialog', { name: 'Accepter une offre de prêt' }));
    fireEvent.click(sheet.getByRole('button', { name: /^Emprunter/ }));
    await waitFor(() =>
      expect(sheet.getByRole('alert').textContent).toContain(
        'conditions de cette offre ont changé',
      ),
    );
    expect(onDone).not.toHaveBeenCalled();
  });

  it('ne prend pas une lecture en échec pour une absence d’offre', async () => {
    state.views['my_loan_offers'] = null;
    await show();
    expect(screen.queryByText('Aucune offre de prêt ne vous attend.')).toBeNull();
    expect(screen.getByRole('button', { name: 'Réessayer' })).toBeTruthy();
  });

  it('garde la feuille ouverte et dit le refus quand la relecture ne rend plus l’offre', async () => {
    api.acceptLoanOffer.mockImplementation(() => {
      state.views['my_loan_offers'] = [];
      return Promise.resolve({ ok: false, error: { code: 'OFFER_CLOSED', message: 'x' } });
    });
    await show();
    fireEvent.click(screen.getByRole('button', { name: "Accepter l'offre de Trapeza" }));
    const sheet = within(screen.getByRole('dialog', { name: 'Accepter une offre de prêt' }));
    fireEvent.click(sheet.getByRole('button', { name: /^Emprunter/ }));
    await waitFor(() =>
      expect(sheet.getByRole('alert').textContent).toContain('retirée ou déjà acceptée'),
    );
    expect(screen.getByRole('dialog', { name: 'Accepter une offre de prêt' })).toBeTruthy();
  });
});
