// @vitest-environment jsdom
// Prêt maritime au départ (#733, #1147) : offre de voyage lue pour ce navire et cette route ; principal, prime et
// échéance au récapitulatif.
import { INITIAL_CONFIG, type GameConfig } from '@oikos/config';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HouseProvider } from '../house';
import fr from '../locales/fr.json';
import { parseShipRules, type ShipRules } from '../ship-rules';

const loanOffers = vi.hoisted(
  () =>
    [] as {
      id: string;
      [key: string]: unknown;
    }[],
);
const sent = vi.hoisted(() => ({
  calls: [] as { input: unknown; key: string }[],
  answers: [] as unknown[],
}));
vi.mock('../data', async () => {
  const { useReducer } = await import('react');
  return {
    useRows: (view: string, _columns: string, _order: string, filters: Record<string, string>) => {
      const [, render] = useReducer((count: number) => count + 1, 0);
      const read = () =>
        view === 'my_graces'
          ? []
          : view === 'my_loan_offers'
            ? loanOffers.filter(
                (row) => row.collateral_to_city_id === filters['collateral_to_city_id'],
              )
            : [{ city_id: 'k', good_id: 'wheat', quantity: 100, reserved: 20 }];
      // Une relecture rend ce que la vue contient alors, et redessine l'écran.
      return {
        rows: read(),
        failed: false,
        reload: () => {
          render();
          return Promise.resolve(read());
        },
      };
    },
  };
});
vi.mock('../api', () => ({
  departVoyage: (input: unknown, _token: string, key: string) => {
    sent.calls.push({ input, key });
    return Promise.resolve(sent.answers.shift());
  },
}));
const { Departure } = await import('./Departure');

const SLUGS = new Map(Object.entries({ k: 'kalliste', e: 'elaia', a: 'ampelos', h: 'halos' }));
const base = parseShipRules({ ships: (INITIAL_CONFIG as GameConfig).ships }) as ShipRules;
// Un droit de port payant à Elaia : 10 oboles ×1,25, arrondi à 13 ; provisions de 5 sur chaque route.
const RULES: ShipRules = {
  ...base,
  routes: base.routes.map((route) => ({ ...route, provisionsOboles: { coaster: 5 } })),
  portDues: {
    ...base.portDues,
    byClassOboles: { coaster: 10 },
    cityCoefficientBps: { elaia: 12_500 },
  },
};
const SHIP = { id: '', class_id: 'coaster', docked_city_id: 'k', laid_up_at: null };
const done = vi.fn((_notice: unknown) => Promise.resolve());

const offersFor = (shipId: string) => [
  {
    id: 'o1',
    bank_name: 'Trapeza',
    bank_city_id: 'k',
    principal: 600,
    rate_bps: 800,
    term_days: 10,
    interest: 14,
    collateral_kind: 'voyage',
    collateral_city_id: 'k',
    collateral_good_id: null,
    collateral_quantity: null,
    collateral_property_id: null,
    collateral_ship_id: shipId,
    collateral_to_city_id: 'e',
    status: 'open',
    created_at: '2999-01-01T00:00:00+00:00',
  },
];
// Une clé d'intention survit au test (mémoire du module) : un navire neuf par test.
let shipNumber = 0;
async function mount(rules: ShipRules = RULES) {
  shipNumber += 1;
  loanOffers.length = 0;
  loanOffers.push(...offersFor(`s${shipNumber}`));
  const instance = i18next.createInstance();
  await instance.use(initReactI18next).init({
    resources: { fr: { translation: fr } },
    lng: 'fr',
    interpolation: { escapeValue: false },
  });
  const house = { id: 'h1', name: 'Test', cityId: 'k', accessToken: 't', cityName: 'Kallistè' };
  const names = { k: 'Kallistè', e: 'Elaia', a: 'Ampélos', h: 'Halos' };
  render(
    <I18nextProvider i18n={instance}>
      <HouseProvider value={{ ...house, cityNames: names, citizenshipStatus: 'metic' }}>
        <Departure
          ship={{ ...SHIP, id: `s${shipNumber}` }}
          shipName="Caboteur"
          rules={rules}
          slugs={SLUGS}
          voyageCounts={new Map()}
          onDone={done}
        />
      </HouseProvider>
    </I18nextProvider>,
  );
}
/** Étapes suivantes du départ (destination, cargaison, récapitulatif) : « Continuer ». */
const next = () => fireEvent.click(screen.getByRole('button', { name: fr.departure.next }));
const ok = {
  ok: true,
  replayed: false,
  data: { toCityId: 'e', arrivesAt: '2026-11-16T16:00:00Z', costOboles: 18 },
};
beforeEach(() => {
  sent.calls = [];
  sent.answers = [];
  done.mockClear();
  window.sessionStorage.clear();
});
afterEach(cleanup);

describe('prêt maritime au départ (#733)', () => {
  it('propose l’offre de cette route, la montre au récapitulatif et l’envoie aux conditions vues', async () => {
    sent.answers.push({
      ...ok,
      data: {
        ...ok.data,
        bottomryLoan: { principal: 600, outstanding: 614, dueAt: '2026-11-26T03:00:00Z' },
      },
    });
    await mount();
    // Route sans offre (Halos) : rien n'est proposé.
    fireEvent.click(screen.getByLabelText(/Halos/));
    next();
    next();
    expect(screen.queryByText('Prêt maritime')).toBeNull();
    cleanup();
    await mount();
    fireEvent.click(screen.getByLabelText(/Elaia/));
    next();
    next();
    expect(screen.getByText('Prêt maritime')).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'Partir sans prêt' })).toHaveProperty('checked', true);
    fireEvent.click(screen.getByRole('radio', { name: /^Trapeza/ }));
    expect(screen.getByText('À rembourser')).toBeTruthy();
    // Principal, prime et échéance (#1147) : la clôture, `termDays` jours de jeu après le départ.
    const line = (term: string) =>
      screen
        .getByText(term, { selector: 'dt' })
        .nextElementSibling?.textContent?.replace(/\p{Zs}/gu, ' ');
    expect(line('Principal versé au départ')).toBe('100 drachmes');
    expect(line('Prime (intérêts fixés)')).toBe('2 drachmes 2 oboles');
    expect(line('Échéance')).toBe('À la clôture, 10 jours de jeu après le départ');
    fireEvent.click(screen.getByRole('button', { name: /^Partir vers Elaia/ }));
    await waitFor(() => expect(done).toHaveBeenCalled());
    expect(sent.calls[0]?.input).toMatchObject({
      toCityId: 'e',
      bottomryLoan: { offerId: 'o1', principal: 600, rateBps: 800, termDays: 10 },
    });
    expect((done.mock.calls[0]?.[0] as { text: string }).text).toMatch(
      /Prêt maritime accepté\s: 100 drachmes versés, 102 drachmes 2 oboles à rembourser, échéance le 26\/11\/2026/,
    );
  });

  it('part sans prêt par défaut : aucune offre n’est envoyée', async () => {
    sent.answers.push(ok);
    await mount();
    fireEvent.click(screen.getByLabelText(/Elaia/));
    next();
    next();
    fireEvent.click(screen.getByRole('button', { name: /^Partir vers Elaia/ }));
    await waitFor(() => expect(done).toHaveBeenCalled());
    expect(sent.calls[0]?.input).not.toHaveProperty('bottomryLoan');
  });

  it('relit les offres après un refus : des conditions changées s’affichent, une offre disparue est décochée', async () => {
    sent.answers.push({ ok: false, error: { code: 'LOAN_TERMS_CHANGED', message: 'x' } });
    await mount();
    fireEvent.click(screen.getByLabelText(/Elaia/));
    next();
    next();
    fireEvent.click(screen.getByRole('radio', { name: /^Trapeza/ }));
    // Entre-temps, la banque a changé le taux de l'offre.
    loanOffers[0] = { ...loanOffers[0], id: 'o1', rate_bps: 900 };
    fireEvent.click(screen.getByRole('button', { name: /^Partir vers Elaia/ }));
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toMatch(
        /conditions du prêt maritime ont changé/,
      ),
    );
    expect(screen.getByRole('radio', { name: /9\s?% l'an/ })).toBeTruthy();
    // Puis l'offre est retirée : plus rien n'est coché ni envoyé.
    sent.answers.push({ ok: false, error: { code: 'LOAN_OFFER_CLOSED', message: 'x' } });
    fireEvent.click(screen.getByRole('radio', { name: /9\s?% l'an/ }));
    loanOffers.length = 0;
    fireEvent.click(screen.getByRole('button', { name: /^Partir vers Elaia/ }));
    await waitFor(() => expect(sent.calls).toHaveLength(2));
    await waitFor(() => expect(screen.queryByText('Prêt maritime')).toBeNull());
  });
});
