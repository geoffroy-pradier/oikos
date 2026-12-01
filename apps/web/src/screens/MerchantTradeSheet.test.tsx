// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HouseProvider } from '../house';
import en from '../locales/en.json';
import fr from '../locales/fr.json';
import type { MerchantOffer } from '../merchants';

// Feuille d'un marché au prix affiché (#747) : commande espionnée, rendue seule.
const api = vi.hoisted(() => ({ tradeWithMerchant: vi.fn() }));
vi.mock('../api', () => api);
const { MerchantTradeSheet } = await import('./MerchantTradeSheet');

const offer = (extra: Partial<MerchantOffer> = {}): MerchantOffer => ({
  id: 'o1',
  visitId: 'v1',
  model: 'phoenician',
  cityId: 'c1',
  endsAt: '2999-01-03T10:00:00+00:00',
  goodId: 'olive_oil',
  side: 'buy',
  priceOboles: 13,
  quantity: 100,
  remaining: 60,
  ...extra,
});
const plain = (node: HTMLElement | null) => node?.textContent?.replace(/\p{Zs}/gu, ' ');
const callbacks = {
  onClose: vi.fn(),
  onDone: vi.fn((_message: string) => Promise.resolve()),
  onRefused: vi.fn(() => Promise.resolve()),
};

async function show(
  props: { offer?: MerchantOffer; free?: number | null; treasury?: number | null } = {},
  lng: 'fr' | 'en' = 'fr',
) {
  const instance = i18next.createInstance();
  await instance.use(initReactI18next).init({
    resources: { fr: { translation: fr }, en: { translation: en } },
    lng,
    interpolation: { escapeValue: false },
  });
  const house = { id: 'h1', name: 'Test', cityId: 'c1', accessToken: 'jeton', cityName: 'K' };
  render(
    <I18nextProvider i18n={instance}>
      <HouseProvider
        value={{ ...house, cityNames: { c1: 'Kallistè' }, citizenshipStatus: 'citizen' }}
      >
        <MerchantTradeSheet
          offer={props.offer ?? offer()}
          cityName="Kallistè"
          free={props.free === undefined ? 25 : props.free}
          treasury={props.treasury === undefined ? 600 : props.treasury}
          {...callbacks}
        />
      </HouseProvider>
    </I18nextProvider>,
  );
  return within(screen.getByRole('dialog'));
}
const next = () => fireEvent.click(screen.getByRole('button', { name: /^(Continuer|Continue)$/ }));

beforeEach(() => {
  api.tradeWithMerchant.mockReset();
  api.tradeWithMerchant.mockResolvedValue({ ok: true, replayed: false, data: { oboles: 130 } });
  for (const fn of Object.values(callbacks)) fn.mockClear();
});
afterEach(cleanup);

describe('feuille d’un marché avec un marchand (#747)', () => {
  it('vend au prix affiché : borne par le stock libre, total chiffré avant l’envoi, prix vu envoyé', async () => {
    const sheet = await show();
    expect(sheet.getByText(/^De 1 à 25$/)).toBeTruthy();
    // Au-delà du stock libre (25) bien que le reste de l'offre soit de 60 : refusé avant l'envoi.
    fireEvent.change(sheet.getByLabelText(/^Quantité vendue/), { target: { value: '26' } });
    expect(sheet.getByRole('alert').textContent).toContain('de 1 à 25');
    fireEvent.change(sheet.getByLabelText(/^Quantité vendue/), { target: { value: '10' } });
    next();
    expect(plain(sheet.getByText('Total reçu').closest('div'))).toContain('21 drachmes 4 oboles');
    expect(plain(sheet.getByText(/^Stock libre après/).closest('div'))).toContain('15');
    expect(plain(sheet.getByText('Trésorerie après').closest('div'))).toContain(
      '121 drachmes 4 oboles',
    );
    fireEvent.click(sheet.getByRole('button', { name: /^Vendre pour/ }));
    await waitFor(() =>
      expect(api.tradeWithMerchant).toHaveBeenCalledWith(
        { offerId: 'o1', quantity: 10, expectedPriceOboles: 13 },
        'jeton',
        expect.any(String),
      ),
    );
    await waitFor(() => expect(callbacks.onClose).toHaveBeenCalled());
    expect(callbacks.onDone.mock.calls[0]?.[0]).toContain('Marché conclu : 10');
  });

  it('achète : borne par la trésorerie au prix affiché, et dit le total payé', async () => {
    const sheet = await show({ offer: offer({ side: 'sell', priceOboles: 30 }) });
    // 600 oboles / 30 = 20 unités au plus, même si le reste de l'offre est de 60.
    expect(sheet.getByText(/^De 1 à 20$/)).toBeTruthy();
    fireEvent.click(sheet.getByRole('button', { name: 'Tout' }));
    next();
    expect(plain(sheet.getByText('Total payé').closest('div'))).toContain('100 drachmes');
    expect(plain(sheet.getByText('Trésorerie après').closest('div'))).toContain('0 obole');
  });

  it('un prix changé est dit dans la feuille, qui reste ouverte, et l’écran relit', async () => {
    api.tradeWithMerchant.mockResolvedValue({
      ok: false,
      error: { code: 'PRICE_CHANGED', message: 'x' },
    });
    const sheet = await show({}, 'en');
    fireEvent.change(sheet.getByLabelText(/^Quantity sold/), { target: { value: '5' } });
    next();
    fireEvent.click(sheet.getByRole('button', { name: /^Sell for/ }));
    await waitFor(() =>
      expect(sheet.getByRole('alert').textContent).toContain('displayed price has changed'),
    );
    expect(callbacks.onRefused).toHaveBeenCalled();
    expect(callbacks.onClose).not.toHaveBeenCalled();
  });

  it('sans stock libre ou sans reste, la feuille le dit et ne laisse rien saisir', async () => {
    let sheet = await show({ free: 0 });
    expect(
      sheet.getByText(
        'Vous n’avez aucun stock libre de Huile d’olive à Kallistè.'.replace(/’/g, "'"),
      ),
    ).toBeTruthy();
    expect(sheet.queryByLabelText(/^Quantité vendue/)).toBeNull();
    cleanup();
    sheet = await show({ offer: offer({ remaining: 0 }) });
    expect(sheet.getByText('Épuisée')).toBeTruthy();
  });

  it('rejoue la même saisie sous la même clé après une réponse perdue', async () => {
    api.tradeWithMerchant
      .mockResolvedValueOnce({ ok: false, error: { code: 'INTERNAL', message: 'x' } })
      .mockResolvedValue({ ok: true, replayed: false, data: { oboles: 65 } });
    const sheet = await show();
    fireEvent.change(sheet.getByLabelText(/^Quantité vendue/), { target: { value: '5' } });
    next();
    fireEvent.click(sheet.getByRole('button', { name: /^Vendre pour/ }));
    await waitFor(() => expect(sheet.getByRole('alert').textContent).not.toBe(''));
    fireEvent.click(sheet.getByRole('button', { name: /^Vendre pour/ }));
    await waitFor(() => expect(api.tradeWithMerchant).toHaveBeenCalledTimes(2));
    const [first, second] = api.tradeWithMerchant.mock.calls as [unknown, string, string][];
    expect(second?.[0]).toEqual(first?.[0]);
    expect(second?.[2]).toBe(first?.[2]);
  });
});
