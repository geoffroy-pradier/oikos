// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HouseProvider } from '../house';
import fr from '../locales/fr.json';

// Offres ouvertes de la banque (#733) : lectures simulées vue par vue, retrait espionné.
const state = vi.hoisted(() => ({ views: {} as Record<string, unknown[] | null>, reads: 0 }));
const api = vi.hoisted(() => ({ withdrawLoanOffer: vi.fn() }));
vi.mock('../api', () => api);
vi.mock('../data', () => ({
  useRows: (view: string, _columns: string, _order: string, filters: unknown) => {
    if (filters === null) return { rows: null, failed: false, reload: () => Promise.resolve(null) };
    const rows = view in state.views ? (state.views[view] ?? null) : [];
    return {
      rows,
      failed: rows === null,
      reload: () => {
        state.reads += 1;
        return Promise.resolve(rows);
      },
    };
  },
}));
const { BankOffers } = await import('./BankOffers');

const offer = (extra = {}) => ({
  id: 'o1',
  borrower_house_id: 'h2',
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
        value={{ ...house, cityNames: { c1: 'Kallistè' }, citizenshipStatus: 'citizen' }}
      >
        <BankOffers onDone={onDone} />
      </HouseProvider>
    </I18nextProvider>,
  );
}

beforeEach(() => {
  api.withdrawLoanOffer.mockReset();
  onDone.mockClear();
  state.reads = 0;
  state.views = {
    my_bank_loan_offers: [offer(), offer({ id: 'o2', status: 'accepted' })],
    houses: [{ id: 'h2', name: 'Alpha', citizenship_status: 'citizen' }],
  };
});
afterEach(cleanup);

describe('offres ouvertes de la banque (#733)', () => {
  it('nomme l’emprunteur, chiffre l’offre et dit sa garantie, offres ouvertes seulement', async () => {
    await show();
    expect(document.querySelectorAll('[data-bank-offer]')).toHaveLength(1);
    const card = within(document.querySelector('[data-bank-offer="o1"]') as HTMLElement);
    expect(card.getByText('Offre à Alpha')).toBeTruthy();
    expect(plain(card.getByText(/à 8 % l'an pendant 10 jours de jeu/))).toContain('100 drachmes');
    expect(card.getByText(/40 Blé de votre stock à Kallistè/)).toBeTruthy();
  });

  it('nomme un logement gagé par le parc public, sans lire les logements de l’emprunteur (#1173)', async () => {
    const home = {
      collateral_kind: 'property',
      collateral_city_id: null,
      collateral_good_id: null,
      collateral_quantity: null,
    };
    state.views['my_bank_loan_offers'] = [
      offer({ ...home, collateral_property_id: 'p7' }),
      offer({ ...home, id: 'o3', collateral_property_id: 'p8', created_at: '2998-01-01' }),
    ];
    state.views['city_properties'] = [
      { id: 'p7', city_id: 'c1', size_id: 'townhouse', lot: 7, for_sale: false },
    ];
    await show();
    const named = within(document.querySelector('[data-bank-offer="o1"]') as HTMLElement);
    expect(named.getByText(/Maison de ville n° 7, Kallistè/)).toBeTruthy();
    // Un logement que le parc ne rend pas reste « un logement de l'emprunteur ».
    const unnamed = within(document.querySelector('[data-bank-offer="o3"]') as HTMLElement);
    expect(unnamed.getByText(/un logement de l'emprunteur/)).toBeTruthy();
  });

  it('retire une offre ouverte et l’annonce', async () => {
    api.withdrawLoanOffer.mockResolvedValue({ ok: true, replayed: false, data: {} });
    await show();
    fireEvent.click(screen.getByRole('button', { name: "Retirer l'offre à Alpha" }));
    await waitFor(() =>
      expect(api.withdrawLoanOffer).toHaveBeenCalledWith(
        { offerId: 'o1' },
        'jeton',
        expect.any(String),
      ),
    );
    await waitFor(() =>
      expect(onDone).toHaveBeenCalledWith("Offre à Alpha retirée : rien n'a bougé."),
    );
    expect(state.reads).toBeGreaterThan(0);
  });

  it('dit une offre déjà acceptée, sans annoncer de retrait, et relit la liste', async () => {
    api.withdrawLoanOffer.mockResolvedValue({
      ok: false,
      error: { code: 'OFFER_CLOSED', message: 'x' },
    });
    await show();
    fireEvent.click(screen.getByRole('button', { name: "Retirer l'offre à Alpha" }));
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toContain('déjà acceptée ou retirée'),
    );
    expect(onDone).not.toHaveBeenCalled();
    expect(state.reads).toBeGreaterThan(0);
  });

  it('ne prend pas une lecture en échec pour l’absence d’offre', async () => {
    state.views['my_bank_loan_offers'] = null;
    await show();
    expect(screen.queryByText(/Aucune offre ouverte/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Réessayer' })).toBeTruthy();
  });
});
