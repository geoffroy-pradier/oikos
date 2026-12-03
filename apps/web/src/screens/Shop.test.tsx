// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HouseProvider } from '../house';
import en from '../locales/en.json';
import fr from '../locales/fr.json';

// Écran Boutique (9, #755) : offres de `shop_rules`, achat fermé au mineur, achat en feuille, droits déjà possédés.
const state = vi.hoisted(() => ({
  rules: null as unknown,
  failed: false,
  buyer: 'adult' as string | null,
  periods: [] as unknown[],
  order: [] as unknown[],
  checkout: vi.fn(),
}));
vi.mock('../api', () => ({
  checkoutShop: state.checkout,
  COMMAND_SUCCEEDED_EVENT: 'oikos:command-succeeded',
}));
vi.mock('../data', () => ({
  useShopRules: () => ({
    rules: state.rules,
    failed: state.failed,
    reload: () => Promise.resolve(),
  }),
  useClockRules: () => ({ rules: null, failed: false, reload: () => Promise.resolve() }),
  useRows: () => ({ rows: state.order, failed: false, reload: () => Promise.resolve([]) }),
}));
vi.mock('../shop-reads', () => ({
  useBuyer: () => ({
    buyer: state.buyer,
    state: state.buyer === null ? 'failed' : 'ready',
    reload: () => Promise.resolve(),
  }),
  useOrders: () => ({ orders: [], reload: () => Promise.resolve() }),
  useEntitlements: () => ({
    periods: state.periods,
    state: 'ready',
    reload: () => Promise.resolve(),
  }),
}));
const { ShopScreen } = await import('./Shop');

const offers = [
  { id: 'patron_month', priceCents: 499, grants: ['patron'], durationDays: 30 },
  { id: 'blazon_star', priceCents: 299, grants: ['blazon_star'], durationDays: null },
];
async function show(language: 'fr' | 'en' = 'fr') {
  const instance = i18next.createInstance();
  await instance.use(initReactI18next).init({
    resources: { fr: { translation: fr }, en: { translation: en } },
    lng: language,
    interpolation: { escapeValue: false },
  });
  const house = { id: 'h1', name: 'Test', cityId: 'c1', accessToken: 'jeton', cityName: 'K' };
  return render(
    <I18nextProvider i18n={instance}>
      <HouseProvider value={{ ...house, cityNames: { c1: 'K' }, citizenshipStatus: 'metic' }}>
        <ShopScreen />
      </HouseProvider>
    </I18nextProvider>,
  );
}
afterEach(() => {
  cleanup();
  state.checkout.mockReset();
  Object.assign(state, { rules: null, failed: false, buyer: 'adult', periods: [], order: [] });
});
const stocked = () => {
  state.rules = { offers, donation_min_cents: 100, donation_max_cents: 10_000 };
};
const buy = (name: string) => {
  const button = buyButton(name);
  if (!button) throw new Error(`pas de bouton d'achat pour ${name}`);
  fireEvent.click(button);
};
const buyButton = (name: string) => screen.queryByRole('button', { name: `Acheter : ${name}` });

describe('écran Boutique (#755)', () => {
  it('montre les offres lues dans shop_rules, avec le prix en euros et la mention sans avantage de jeu', async () => {
    stocked();
    await show('en');
    expect(screen.getByText(en.shop.noAdvantage.title)).toBeTruthy();
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    expect(screen.getByText('€4.99')).toBeTruthy();
    expect(screen.getByText('€2.99')).toBeTruthy();
  });

  it('une lecture en échec n’est pas une boutique vide : elle est dite, sans offre', async () => {
    state.failed = true;
    await show();
    expect(screen.getByRole('button', { name: fr.app.retry })).toBeTruthy();
    expect(screen.queryByText(fr.shop.offers.none)).toBeNull();
  });

  it('une boutique sans offre le dit', async () => {
    state.rules = { offers: [], donation_min_cents: null, donation_max_cents: null };
    await show();
    expect(screen.getByText(fr.shop.offers.none)).toBeTruthy();
  });

  it.each([
    ['minor', fr.shop.closed.minor],
    ['undeclared', fr.shop.closed.undeclared],
  ])(
    'un compte « %s » voit les offres sans bouton d’achat, et l’écran dit pourquoi',
    async (buyer, text) => {
      stocked();
      state.buyer = buyer;
      await show();
      expect(screen.getByText(text)).toBeTruthy();
      expect(screen.getAllByRole('listitem')).toHaveLength(2);
      expect(screen.queryByRole('button', { name: /^Acheter/ })).toBeNull();
    },
  );

  it('le compte sans naissance déclarée est renvoyé aux Réglages, où il la déclare (#1319), pas au support', () => {
    expect(fr.shop.closed.undeclared).toContain('Réglages');
    expect(en.shop.closed.undeclared).toContain('Settings');
    expect(fr.shop.closed.undeclared).not.toContain('support');
    expect(en.shop.closed.undeclared).not.toContain('support');
  });

  it('un cosmétique déjà possédé n’offre pas l’achat ; l’abonnement reste offert', async () => {
    stocked();
    state.periods = [
      {
        entitlement: 'blazon_star',
        starts_at: '2026-01-01T00:00:00Z',
        ends_at: null,
        order_id: null,
      },
    ];
    await show();
    expect(screen.getByText(fr.shop.owned)).toBeTruthy();
    expect(buyButton(fr.shop.offers.patron_month.name)).not.toBeNull();
    expect(screen.getAllByRole('button', { name: /^Acheter/ })).toHaveLength(1);
  });

  it('le bouton d’achat ouvre la feuille de cette offre', async () => {
    stocked();
    await show();
    buy(fr.shop.offers.patron_month.name);
    expect(
      await screen.findByRole('dialog', { name: `Acheter : ${fr.shop.offers.patron_month.name}` }),
    ).toBeTruthy();
  });

  it('une majorité illisible propose de relire et n’offre aucun achat', async () => {
    stocked();
    state.buyer = null;
    await show();
    expect(screen.getByRole('button', { name: fr.app.retry })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Acheter/ })).toBeNull();
  });

  it('Mes achats est un onglet : ses droits ne se lisent qu’une fois ouvert', async () => {
    stocked();
    await show();
    expect(screen.queryByRole('heading', { name: fr.shop.mine.rights })).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: fr.shop.tabs.mine }));
    expect(screen.getByRole('heading', { name: fr.shop.mine.rights })).toBeTruthy();
  });
});
