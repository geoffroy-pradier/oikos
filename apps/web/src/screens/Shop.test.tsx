// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';
import en from '../locales/en.json';
import fr from '../locales/fr.json';

// Écran Boutique (9, #755), partie lecture : offres de `shop_rules`.
const state = vi.hoisted(() => ({
  rules: null as unknown,
  failed: false,
}));
vi.mock('../data', () => ({
  useShopRules: () => ({
    rules: state.rules,
    failed: state.failed,
    reload: () => Promise.resolve(),
  }),
  useClockRules: () => ({ rules: null, failed: false, reload: () => Promise.resolve() }),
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
  return render(
    <I18nextProvider i18n={instance}>
      <ShopScreen />
    </I18nextProvider>,
  );
}
afterEach(() => {
  cleanup();
  Object.assign(state, { rules: null, failed: false });
});

describe('écran Boutique (#755)', () => {
  it('montre les offres lues dans shop_rules, avec le prix en euros et la mention sans avantage de jeu', async () => {
    state.rules = { offers, donation_min_cents: 100, donation_max_cents: 10_000 };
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
});
