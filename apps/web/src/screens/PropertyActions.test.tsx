// @vitest-environment jsdom
import { INITIAL_CONFIG, type GameConfig } from '@oikos/config';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import i18next from 'i18next';
import type { ReactNode } from 'react';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HouseProvider } from '../house';
import fr from '../locales/fr.json';

// Écran Immobilier, commandes du propriétaire (#259, #404) : lectures et commandes simulées.
const config = INITIAL_CONFIG as GameConfig;
const state = vi.hoisted(() => ({ views: {} as Record<string, unknown[] | null> }));
const api = vi.hoisted(() => ({ propertyCommand: vi.fn() }));
vi.mock('../api', () => ({ propertyCommand: api.propertyCommand }));
vi.mock('../data', () => ({
  useRows: (view: string) => {
    const rows = view in state.views ? (state.views[view] ?? null) : [];
    return { rows, failed: rows === null, reload: () => Promise.resolve(rows) };
  },
  useClockRules: () => ({ rules: null, failed: false, reload: () => Promise.resolve() }),
}));
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children }: { children: ReactNode }) => <a href="/">{children}</a>,
  useRouterState: () => '/immobilier',
}));
const { PropertyScreen } = await import('./Property');

const townhouse = config.properties.sizes.find((size) => size.id === 'townhouse');
const mine = {
  id: 'p9',
  city_id: 'c1',
  size_id: 'townhouse',
  lot: 9,
  condition: 6000,
  upkeep_unpaid_since: null,
};
/** `screen` : modules relus après `vi.resetModules()`, comme après un rechargement de la page. */
async function showProperty(modules = { PropertyScreen, HouseProvider }) {
  const instance = i18next.createInstance();
  await instance.use(initReactI18next).init({
    resources: { fr: { translation: fr } },
    lng: 'fr',
    interpolation: { escapeValue: false },
  });
  const house = { id: 'h1', name: 'Test', cityId: 'c1', accessToken: 't', cityName: 'Kallistè' };
  return render(
    <I18nextProvider i18n={instance}>
      <modules.HouseProvider
        value={{
          ...house,
          cityNames: { c1: 'Kallistè', c2: 'Thalassa' },
          citizenshipStatus: 'metic',
        }}
      >
        <modules.PropertyScreen />
      </modules.HouseProvider>
    </I18nextProvider>,
  );
}
beforeEach(() => {
  window.sessionStorage.clear();
  api.propertyCommand.mockReset();
  api.propertyCommand.mockResolvedValue({ ok: true, data: {}, replayed: false });
  state.views = {
    property_rules: [{ properties: config.properties }],
    property_offers_upkeep: [
      {
        property_id: 'p2',
        city_id: 'c1',
        size_id: 'townhouse',
        lot: 2,
        condition: 8000,
        kind: 'lease',
        price_oboles: 30,
        upkeep_unpaid: false,
        upkeep_unpaid_day: null,
      },
    ],
    my_properties: [mine],
  };
});
afterEach(cleanup);
const sent = () => api.propertyCommand.mock.calls.map((call) => [call[0], call[1], call[3]]);
const sheet = () => within(screen.getByRole('dialog'));
const click = (name: RegExp | string) => fireEvent.click(sheet().getByRole('button', { name }));
const confirm = () => click(/^Confirmer/);
const field = (name: RegExp) => sheet().getByRole('spinbutton', { name });
const salePrice = /^Prix de vente, en oboles — /;
/** Dans la fiche : la commande choisie, le prix saisi, le récapitulatif, la confirmation. */
const list = (action: RegExp, price: RegExp, value: string) => {
  click(action);
  fireEvent.change(field(price), { target: { value } });
  click(fr.stepper.next);
  confirm();
};
/** Ouvre la fiche d'un bien (« Gérer »), où sont ses commandes ; une fiche déjà ouverte se ferme d'abord. */
const manage = (lot = 9) => {
  const opened = screen.queryByRole('dialog');
  if (opened) fireEvent.keyDown(opened, { key: 'Escape' });
  const name = new RegExp(`^Gérer — .* n° ${lot}, `);
  fireEvent.click(screen.getAllByRole('button', { name })[0] as HTMLElement);
};

describe('commandes du propriétaire (#259)', () => {
  it('rénovation au coût en vigueur, en oboles et en biens', async () => {
    await showProperty();
    manage();
    click(/^Rénover/);
    // Le récapitulatif dit le coût et l'état rendu : 60 % → 100 %.
    expect(screen.getByRole('dialog').textContent).toMatch(/60\s%\s→\s100\s%/);
    confirm();
    await waitFor(() => expect(api.propertyCommand).toHaveBeenCalledTimes(1));
    expect(sent()[0]?.slice(0, 2)).toEqual([
      'property.renovate',
      {
        propertyId: 'p9',
        expectedCostOboles: townhouse?.renovation.oboles,
        expectedGoods: townhouse?.renovation.goods,
      },
    ]);
    expect(await screen.findByText(fr.property.done.renovate)).toBeTruthy();
    // La fiche fermée, le foyer va au résultat, sous le titre de la liste.
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() =>
      expect(document.activeElement?.textContent).toBe(fr.property.done.renovate),
    );
  });

  it('mise en vente et en location au prix saisi ; sans prix valable, rien ne part', async () => {
    await showProperty();
    manage();
    click(/^Mettre en vente — Maison de ville n° 9/);
    fireEvent.change(field(salePrice), { target: { value: '-3' } });
    // Sans prix valable, le récapitulatif ne s'ouvre pas, et la saisie dit pourquoi.
    click(fr.stepper.next);
    expect(sheet().getByRole('button', { name: fr.stepper.next }).hasAttribute('disabled')).toBe(
      true,
    );
    expect(api.propertyCommand).not.toHaveBeenCalled();
    expect(screen.getByText(fr.property.priceInvalid)).toBeTruthy();
    fireEvent.change(field(salePrice), { target: { value: '500' } });
    click(fr.stepper.next);
    click(/^Confirmer l'offre — 83 drachmes 2 oboles$/);
    await waitFor(() => expect(api.propertyCommand).toHaveBeenCalledTimes(1));
    // La commande a fermé la fiche : on la rouvre. Le loyer a sa propre saisie, vide.
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    manage();
    click(/^Mettre en location — /);
    expect((field(/^Loyer par jour, en oboles — /) as HTMLInputElement).value).toBe('');
    // Le plafond du loyer de ce bien (#1097) : 60 points de base de 3 000 oboles.
    expect(screen.getByText(fr.property.rentCap.replace('{{cost}}', '3 drachmes'))).toBeTruthy();
    fireEvent.change(field(/^Loyer par jour, en oboles — /), { target: { value: '12' } });
    click(fr.stepper.next);
    confirm();
    await waitFor(() => expect(api.propertyCommand).toHaveBeenCalledTimes(2));
    expect(sent().map(([name, input]) => [name, input])).toEqual([
      ['property.listForSale', { propertyId: 'p9', priceOboles: 500 }],
      ['property.offerLease', { propertyId: 'p9', rentOboles: 12 }],
    ]);
  });
  it('une offre ouverte se retire ; un bien loué ne s’offre pas ; un bien neuf ne se rénove pas', async () => {
    state.views['my_properties'] = [
      { ...mine, id: 'p2', lot: 2, condition: 10000 },
      { ...mine, id: 'p5', lot: 5 },
    ];
    state.views['my_leases'] = [
      { id: 'l1', property_id: 'p5', city_id: 'c1', size_id: 'townhouse', lot: 5 },
    ]
      .map((row) => ({ ...row, tenant_house_id: 'h2', rent_oboles: 40, end_requested_at: null }))
      .map((row) => ({ ...row, ended_at: null, ended_day: null, end_reason: null }));
    await showProperty();
    const renovations = [2, 5].map((lot) => {
      manage(lot);
      // Ni l'un ni l'autre ne s'offre : l'un a son offre ouverte, l'autre est loué.
      expect(sheet().queryAllByRole('button', { name: /^Mettre en/ })).toHaveLength(0);
      return screen.queryAllByRole('button', { name: /^Rénover/ }).length;
    });
    expect(renovations).toEqual([0, 1]);
    manage(2);
    click(/^Retirer l'offre de location/);
    confirm();
    await waitFor(() => expect(api.propertyCommand).toHaveBeenCalledTimes(1));
    expect(sent()[0]?.slice(0, 2)).toEqual(['property.withdrawOffer', { propertyId: 'p2' }]);
  });

  it('mise en vente : net du vendeur annoncé au taux de la cité du bien, arrondi comme l’API', async () => {
    state.views['market_rules'] = [{ market_tax: { rateBps: 300, burnShareBps: 5000 } }];
    state.views['city_rates'] = [
      { city_id: 'c1', market_tax_rate_bps: 1000 },
      { city_id: 'c2', market_tax_rate_bps: 500 },
    ];
    state.views['my_properties'] = [mine, { ...mine, id: 'p4', city_id: 'c2', lot: 4 }];
    await showProperty();
    // Kallistè, 10 % : taxe de 60,1 oboles arrondie à 61, comme `marketTax` côté API.
    const kalliste =
      "Net attendu au taux en vigueur aujourd'hui : 90 drachmes (100 drachmes 1 obole moins 10 drachmes 1 obole de taxe de marché de la cité).";
    const thalassa =
      "Net attendu au taux en vigueur aujourd'hui : 95 drachmes (100 drachmes moins 5 drachmes de taxe de marché de la cité).";
    // Le net décrit la saisie et le bouton de mise en vente de son bien.
    const described = (element: HTMLElement) =>
      (element.getAttribute('aria-describedby') ?? '')
        .split(' ')
        .map((id) => document.getElementById(id)?.textContent)
        .join(' ');
    const typed = (lot: number, price: string) => {
      manage(lot);
      expect(screen.queryByText(/^Net attendu/)).toBeNull();
      click(/^Mettre en vente — /);
      fireEvent.change(field(salePrice), { target: { value: price } });
      return field(salePrice);
    };
    expect(described(typed(9, '601'))).toContain(kalliste);
    // Sous la saisie, et repris au récapitulatif, encore caché.
    expect(screen.getAllByText(kalliste)).toHaveLength(2);
    typed(4, '600');
    expect(screen.getAllByText(thalassa)).toHaveLength(2);
    // Le récapitulatif reprend le net, avant la confirmation.
    click(fr.stepper.next);
    expect(sheet().getByText('95 drachmes')).toBeTruthy();
    // Le net suit la liste des faits, hors du `<dl>`, qui n'admet que des termes et des définitions.
    expect(screen.getByRole('dialog').querySelector('dl p, dl > :not(div, dt, dd)')).toBeNull();
    // Le loyer n'est pas une vente : aucun net sous sa saisie, seulement son plafond (#1097).
    click(fr.property.backToActions);
    click(/^Mettre en location — /);
    fireEvent.change(field(/^Loyer par jour/), { target: { value: '600' } });
    expect(described(field(/^Loyer par jour/))).toBe(
      fr.property.rentCap.replace('{{cost}}', '3 drachmes'),
    );
  });

  it('taux de la cité non lu (ligne absente ou lecture en échec) : aucun net annoncé', async () => {
    state.views['market_rules'] = [{ market_tax: { rateBps: 300, burnShareBps: 5000 } }];
    for (const rates of [[{ city_id: 'c2', market_tax_rate_bps: 500 }], null]) {
      state.views['city_rates'] = rates;
      await showProperty();
      manage();
      click(/^Mettre en vente — /);
      fireEvent.change(field(salePrice), { target: { value: '600' } });
      expect(screen.queryByText(/^Net attendu/)).toBeNull();
      expect(field(salePrice).getAttribute('aria-describedby')).toBeNull();
      cleanup();
    }
  });

  it('mise en vente sans réponse : la clé, gardée en session, repart après réouverture de l’écran', async () => {
    api.propertyCommand.mockResolvedValueOnce({
      ok: false,
      error: { code: 'INTERNAL', message: 'lost' },
    });
    const sell = async (modules?: Parameters<typeof showProperty>[0]) => {
      await showProperty(modules);
      manage();
      list(/^Mettre en vente — /, salePrice, '500');
    };
    await sell();
    await waitFor(() => expect(api.propertyCommand).toHaveBeenCalledTimes(1));
    expect(await screen.findByText(fr.errors.INTERNAL)).toBeTruthy();
    const first = sent()[0]?.[2];
    const stored = Object.keys(window.sessionStorage).filter((name) =>
      name.startsWith('oikos.pending.property.h1.'),
    );
    expect(stored).toHaveLength(1);
    expect(window.sessionStorage.getItem(stored[0] as string)).toContain(String(first));
    cleanup();
    // Rechargement : la mémoire des modules est perdue, seule la session garde la clé.
    vi.resetModules();
    await sell({ ...(await import('./Property')), ...(await import('../house')) });
    await waitFor(() => expect(api.propertyCommand).toHaveBeenCalledTimes(2));
    expect(sent()[1]).toEqual([
      'property.listForSale',
      { propertyId: 'p9', priceOboles: 500 },
      first,
    ]);
    // Réponse reçue : la clé est rendue, le prochain essai en prendra une neuve.
    await waitFor(() => expect(window.sessionStorage.length).toBe(0));
  });

  it('commande aboutie sans réponse : la relecture qui montre l’effet rend la clé, la même demande repart sous une clé neuve', async () => {
    const listed = {
      ...mine,
      property_id: 'p9',
      kind: 'sale',
      price_oboles: 500,
      upkeep_unpaid: false,
      upkeep_unpaid_day: null,
    };
    const lost = { ok: false, error: { code: 'INTERNAL', message: 'lost' } };
    api.propertyCommand
      .mockImplementationOnce(() => {
        // La mise en vente a abouti, sa réponse s'est perdue : la relecture montre l'offre ouverte.
        state.views['property_offers_upkeep'] = [listed];
        return Promise.resolve(lost);
      })
      .mockImplementationOnce(() => {
        state.views['property_offers_upkeep'] = [];
        return Promise.resolve({ ok: true, data: {}, replayed: false });
      });
    state.views['property_offers_upkeep'] = [];
    await showProperty();
    const sell = () => {
      manage();
      list(/^Mettre en vente — /, salePrice, '500');
    };
    sell();
    await waitFor(() => expect(api.propertyCommand).toHaveBeenCalledTimes(1));
    expect(await screen.findByText(fr.errors.INTERNAL)).toBeTruthy();
    // L'effet est lu : la mise en vente n'est plus proposée, sa clé est rendue.
    await waitFor(() => expect(window.sessionStorage.length).toBe(0));
    // La fiche, restée ouverte sur la réponse perdue, propose maintenant le retrait de l'offre lue.
    await screen.findByRole('button', { name: /^Retirer l'offre/ });
    click(/^Retirer l'offre/);
    confirm();
    await waitFor(() => expect(api.propertyCommand).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    sell();
    await waitFor(() => expect(api.propertyCommand).toHaveBeenCalledTimes(3));
    const [first, , again] = sent();
    expect(again?.slice(0, 2)).toEqual(first?.slice(0, 2));
    expect(again?.[2]).not.toBe(first?.[2]);
  });

  it('mise en vente sans réponse puis refusée : la fiche reste ouverte, saisie gardée, même clé', async () => {
    api.propertyCommand
      .mockResolvedValueOnce({ ok: false, error: { code: 'INTERNAL', message: 'lost' } })
      .mockResolvedValueOnce({ ok: false, error: { code: 'PRICE_CHANGED', message: 'x' } });
    await showProperty();
    manage();
    // Région d'alerte de la fiche, sous ses commandes, présente avant le refus.
    const alert = [...screen.getByRole('dialog').querySelectorAll('[role="alert"]')].at(-1);
    expect(alert?.textContent).toBe('');
    click(/^Mettre en vente — /);
    fireEvent.change(field(salePrice), { target: { value: '500' } });
    click(fr.stepper.next);
    const offer = /^Confirmer l'offre — 83 drachmes 2 oboles$/;
    for (const [times, said] of [
      [1, fr.errors.INTERNAL],
      [2, fr.errors.PRICE_CHANGED],
    ] as const) {
      await waitFor(() =>
        expect(sheet().getByRole('button', { name: offer }).hasAttribute('disabled')).toBe(false),
      );
      click(offer);
      await waitFor(() => expect(api.propertyCommand).toHaveBeenCalledTimes(times));
      await waitFor(() => expect(alert?.textContent).toBe(said));
    }
    // Toujours au récapitulatif, le prix saisi gardé.
    expect(sheet().getByRole('button', { name: offer })).toBeTruthy();
    expect(
      (sheet().getByRole('spinbutton', { hidden: true, name: salePrice }) as HTMLInputElement)
        .value,
    ).toBe('500');
    const [first, again] = sent();
    expect(again?.[2]).toBe(first?.[2]);
  });

  it('rénovation refusée : le récapitulatif reste ouvert, avec le refus près du bouton', async () => {
    api.propertyCommand.mockResolvedValueOnce({
      ok: false,
      error: { code: 'PRICE_CHANGED', message: 'x' },
    });
    await showProperty();
    manage();
    fireEvent.click(screen.getByRole('button', { name: /^Rénover/ }));
    confirm();
    await waitFor(() => expect(screen.getAllByText(fr.errors.PRICE_CHANGED)).toHaveLength(1));
    expect(screen.getByRole('button', { name: fr.property.confirm.renovate })).toBeTruthy();
    expect(screen.getByRole('dialog').textContent).toMatch(/60\s%\s→\s100\s%/);
  });
});
