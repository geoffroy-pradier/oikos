// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HouseProvider } from '../house';
import fr from '../locales/fr.json';
import type { ShopOffer } from '../shop';

// Feuille d'achat (9, #755) : retour du paiement (statut, focus, vérification) et prix refusé.
const state = vi.hoisted(() => ({
  checkout: vi.fn(),
  status: 'open' as string,
  reads: vi.fn(),
}));
vi.mock('../api', () => ({ checkoutShop: state.checkout }));
vi.mock('../data', () => ({
  useRows: () => ({
    rows: [{ status: state.status }],
    failed: false,
    reload: () => {
      state.reads();
      return Promise.resolve([]);
    },
  }),
}));
const { ShopPurchaseSheet } = await import('./ShopPurchaseSheet');

const offer: ShopOffer = {
  id: 'blazon_star',
  priceCents: 299,
  grants: ['blazon_star'],
  durationDays: null,
  kind: 'cosmetic',
};
const calls = { onClose: vi.fn(), onStale: vi.fn(), onChanged: vi.fn() };
async function toPending() {
  state.checkout.mockReset();
  state.checkout.mockResolvedValue({
    ok: true,
    data: { orderId: 'o1', checkoutUrl: 'https://pay.example/o1' },
    replayed: false,
  });
  vi.spyOn(window, 'open').mockReturnValue(null);
  const instance = i18next.createInstance();
  await instance.use(initReactI18next).init({
    resources: { fr: { translation: fr } },
    lng: 'fr',
    interpolation: { escapeValue: false },
  });
  const house = { id: 'h1', name: 'Test', cityId: 'c1', accessToken: 'jeton', cityName: 'K' };
  const sheet = (onChanged: () => void) => (
    <I18nextProvider i18n={instance}>
      <HouseProvider value={{ ...house, cityNames: { c1: 'K' }, citizenshipStatus: 'metic' }}>
        <ShopPurchaseSheet offer={offer} {...calls} onChanged={onChanged} />
      </HouseProvider>
    </I18nextProvider>
  );
  const view = render(sheet(calls.onChanged));
  fireEvent.click(screen.getByRole('button', { name: fr.steps.next }));
  // Les mentions de vente et de rétractation précèdent le paiement, et rien n'est envoyé avant la confirmation.
  expect(screen.getByText(fr.shop.terms)).toBeTruthy();
  expect(screen.getByText(fr.shop.withdrawal)).toBeTruthy();
  expect(state.checkout).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: /^Payer/ }));
  await screen.findByRole('link', { name: fr.shop.pending.open });
  expect(state.checkout).toHaveBeenCalledWith(
    { offerId: 'blazon_star', priceCents: 299 },
    'jeton',
    expect.any(String),
  );
  expect(screen.getByRole('link', { name: fr.shop.pending.open }).getAttribute('href')).toBe(
    'https://pay.example/o1',
  );
  return { view, sheet };
}
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  state.status = 'open';
});

describe('feuille d’achat (#755)', () => {
  it('une commande payée relit les droits une seule fois, même quand l’écran se redessine', async () => {
    state.status = 'paid';
    const { view, sheet } = await toPending();
    await waitFor(() => expect(calls.onChanged).toHaveBeenCalledTimes(1));
    const again = vi.fn();
    view.rerender(sheet(again));
    view.rerender(sheet(vi.fn()));
    expect(calls.onChanged).toHaveBeenCalledTimes(1);
    expect(again).not.toHaveBeenCalled();
    expect(screen.getByText(fr.shop.pending.paid)).toBeTruthy();
  });

  it('une commande en échec le dit et ne relit pas les droits ; en attente, elle attend', async () => {
    state.status = 'failed';
    await toPending();
    expect(screen.getByText(fr.shop.pending.failed)).toBeTruthy();
    expect(calls.onChanged).not.toHaveBeenCalled();
    cleanup();
    state.status = 'open';
    await toPending();
    expect(screen.getByText(fr.shop.pending.open_status)).toBeTruthy();
  });

  it('la commande est relue au retour du foyer sur la fenêtre et au bouton « Vérifier mon paiement »', async () => {
    await toPending();
    state.reads.mockClear();
    fireEvent(window, new Event('focus'));
    expect(state.reads).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: fr.shop.pending.check }));
    expect(state.reads).toHaveBeenCalledTimes(2);
  });

  it('un prix changé fait relire les règles, sans ouvrir de paiement', async () => {
    await refused('PRICE_CHANGED');
    await waitFor(() => expect(calls.onStale).toHaveBeenCalledTimes(1));
    expect(calls.onChanged).not.toHaveBeenCalled();
    expect(screen.queryByRole('link', { name: fr.shop.pending.open })).toBeNull();
  });

  it('un droit déjà possédé ou un abonnement en cours (#1317) est dit et fait relire les droits, sans paiement', async () => {
    for (const code of ['ALREADY_OWNED', 'ALREADY_SUBSCRIBED'] as const) {
      await refused(code);
      expect(await screen.findByText(fr.shop.errors[code])).toBeTruthy();
      expect(calls.onChanged).toHaveBeenCalledTimes(1);
      expect(calls.onStale).not.toHaveBeenCalled();
      expect(screen.queryByRole('link', { name: fr.shop.pending.open })).toBeNull();
      cleanup();
      vi.clearAllMocks();
    }
  });
});

/** Ouvre la feuille et confirme l'achat, que l'API refuse sous `code`. */
async function refused(code: string) {
  state.checkout.mockResolvedValue({ ok: false, error: { code, message: 'x' } });
  const instance = i18next.createInstance();
  await instance.use(initReactI18next).init({
    resources: { fr: { translation: fr } },
    lng: 'fr',
    interpolation: { escapeValue: false },
  });
  const house = { id: 'h1', name: 'Test', cityId: 'c1', accessToken: 'jeton', cityName: 'K' };
  render(
    <I18nextProvider i18n={instance}>
      <HouseProvider value={{ ...house, cityNames: { c1: 'K' }, citizenshipStatus: 'metic' }}>
        <ShopPurchaseSheet offer={offer} {...calls} />
      </HouseProvider>
    </I18nextProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: fr.steps.next }));
  fireEvent.click(screen.getByRole('button', { name: /^Payer/ }));
  await waitFor(() => expect(state.checkout).toHaveBeenCalledTimes(1));
}
