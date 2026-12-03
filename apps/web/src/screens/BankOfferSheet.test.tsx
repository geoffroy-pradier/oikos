// @vitest-environment jsdom
import type { GameConfig } from '@oikos/config';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BankRules, MyBank } from '../banks';
import { HouseProvider } from '../house';
import fr from '../locales/fr.json';

// Feuille d'offre de prêt (#733) : maisons lues par une base simulée, commande espionnée ; navires à quai de
// l'emprunteur et règles du transport simulés pour la garantie en voyage (#1147) ; parc public des cités et logements
// de la maison simulés pour la garantie en logement (#1173).
const db = vi.hoisted(() => ({
  houses: [] as { id: string; name: string }[],
  npcs: [] as string[],
  ships: [] as { id: string; house_id: string; class_id: string; docked_city_id: string }[],
  park: [] as { id: string; city_id: string; size_id: string; lot: number; for_sale: boolean }[],
  mine: [] as { id: string }[],
  /** Vue dont la lecture échoue (réseau coupé, #1479). */
  down: '',
}));
const api = vi.hoisted(() => ({ offerBankLoan: vi.fn() }));
vi.mock('../api', () => api);
vi.mock('../supabase', () => ({
  supabase: {
    from: (view: string) => ({
      select: () => ({
        ilike: (_column: string, name: string) => ({
          limit: () =>
            Promise.resolve({
              data: db.houses.filter((row) => row.name.toLowerCase() === name.toLowerCase()),
              error: db.down === view ? { message: 'down' } : null,
            }),
        }),
        eq: (_column: string, id: string) => ({
          limit: () =>
            Promise.resolve({
              data: view === 'npc_houses' ? db.npcs.filter((npc) => npc === id) : [],
              error: db.down === view ? { message: 'down' } : null,
            }),
        }),
      }),
    }),
  },
}));
vi.mock('../data', async () => {
  const { parseShipRules } = await import('../ship-rules');
  const { INITIAL_CONFIG } = await import('@oikos/config');
  const rules = parseShipRules({ ships: (INITIAL_CONFIG as GameConfig).ships });
  const { useReducer } = await import('react');
  const ships = () => Promise.resolve(db.ships);
  return {
    useRows: (view: string, _columns: string, _order: string, filters: { city_id?: string }) => {
      const [, reread] = useReducer((n: number) => n + 1, 0);
      const rows =
        view === 'city_properties'
          ? db.park.filter((row) => row.city_id === filters.city_id)
          : view === 'my_properties'
            ? db.mine
            : db.ships;
      return { rows, failed: false, reload: () => (reread(), ships()) };
    },
    useShipRules: () => ({ rules, failed: false, reload: ships }),
  };
});
const { BankOfferSheet } = await import('./BankOfferSheet');

const RULES: BankRules = {
  charterFee: 600,
  minCapital: 6000,
  reserveRatioBps: 2000,
  depositRate: { min: 100, max: 500 },
  loanRate: { min: 400, max: 1500 },
};
const BANK: MyBank = {
  id: 'b1',
  name: 'Trapeza',
  depositRateBps: 100,
  loanRateBps: 800,
  vault: 7200,
  requiredReserve: 6000,
  deposits: 1200,
  depositors: 2,
  loans: 0,
};
const callbacks = {
  onClose: vi.fn(),
  onDone: vi.fn((_message: string) => Promise.resolve()),
  onRefused: vi.fn(() => Promise.resolve()),
};
const plain = (node: HTMLElement | null) => node?.textContent?.replace(/\p{Zs}/gu, ' ');

async function show(bank: MyBank = BANK) {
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
  render(
    <I18nextProvider i18n={instance}>
      <HouseProvider
        value={{
          ...house,
          cityNames: { c1: 'Kallistè', c2: 'Théra' },
          citySlugs: { c1: 'kalliste', c2: 'elaia' },
          citizenshipStatus: 'citizen',
        }}
      >
        <BankOfferSheet bank={bank} rules={RULES} {...callbacks} />
      </HouseProvider>
    </I18nextProvider>,
  );
  return within(screen.getByRole('dialog', { name: 'Offrir un prêt' }));
}
const next = () => fireEvent.click(screen.getByRole('button', { name: 'Continuer' }));
const typeName = (sheet: ReturnType<typeof within>, name: string) =>
  fireEvent.change(sheet.getByLabelText('Nom de la maison emprunteuse'), {
    target: { value: name },
  });

beforeEach(() => {
  api.offerBankLoan.mockReset();
  Object.values(callbacks).forEach((fn) => fn.mockClear());
  db.houses = [
    { id: 'h2', name: 'Alpha' },
    { id: 'h1', name: 'Test' },
    { id: 'h3', name: 'Pnj' },
  ];
  db.npcs = ['h3'];
  db.ships = [
    { id: 's1', house_id: 'h2', class_id: 'coaster', docked_city_id: 'c1' },
    { id: 's2', house_id: 'h2', class_id: 'round_ship', docked_city_id: 'c1' },
  ];
  db.park = [
    { id: 'p7', city_id: 'c1', size_id: 'townhouse', lot: 7, for_sale: false },
    { id: 'p2', city_id: 'c1', size_id: 'tenement', lot: 2, for_sale: false },
    { id: 'p3', city_id: 'c1', size_id: 'townhouse', lot: 3, for_sale: true },
    { id: 'p4', city_id: 'c1', size_id: 'townhouse', lot: 4, for_sale: false },
    { id: 'p9', city_id: 'c2', size_id: 'townhouse', lot: 9, for_sale: true },
  ];
  db.mine = [{ id: 'p4' }];
  db.down = '';
});
afterEach(cleanup);

describe('feuille d’offre de prêt (#733)', () => {
  it('trouve l’emprunteur par son nom, hors sa maison et les maisons de PNJ', async () => {
    const sheet = await show();
    const forward = sheet.getByRole('button', { name: 'Continuer' }) as HTMLButtonElement;
    expect(forward.disabled).toBe(true);
    typeName(sheet, 'Test');
    await waitFor(() => expect(sheet.getByText(/ne prête pas à sa propre maison/)).toBeTruthy());
    expect(forward.disabled).toBe(true);
    typeName(sheet, 'Pnj');
    await waitFor(() =>
      expect(sheet.getByText('Aucune maison de joueur ne porte ce nom.')).toBeTruthy(),
    );
    typeName(sheet, 'alpha');
    await waitFor(() => expect(sheet.getByText('Maison trouvée : Alpha.')).toBeTruthy());
    expect(forward.disabled).toBe(false);
  });

  it('une lecture en échec n’est pas prise pour « aucune maison » : elle est dite (#1479)', async () => {
    const sheet = await show();
    const forward = sheet.getByRole('button', { name: 'Continuer' }) as HTMLButtonElement;
    for (const view of ['houses', 'npc_houses']) {
      db.down = view;
      typeName(sheet, view === 'houses' ? 'alpha' : 'Alpha');
      await waitFor(() =>
        expect(sheet.getByText('Impossible de lire vos données pour le moment.')).toBeTruthy(),
      );
      expect(sheet.queryByText('Aucune maison de joueur ne porte ce nom.')).toBeNull();
      expect(forward.disabled).toBe(true);
    }
  });

  it('borne le principal par ce que le coffre prête au-delà de la réserve, et chiffre l’intérêt', async () => {
    const sheet = await show();
    typeName(sheet, 'Alpha');
    await waitFor(() => expect(sheet.getByText('Maison trouvée : Alpha.')).toBeTruthy());
    next();
    expect(sheet.getByText(/^De 1 à 1\s200 oboles : ce que le coffre prête/)).toBeTruthy();
    fireEvent.change(sheet.getByLabelText(/^Principal offert/), { target: { value: '1201' } });
    expect((sheet.getByRole('button', { name: 'Continuer' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    fireEvent.change(sheet.getByLabelText(/^Principal offert/), { target: { value: '600' } });
    // 600 × 8 % × 30 j ÷ 365 = 3,9 : quatre oboles, comptées au-dessus.
    expect(plain(sheet.getByText(/^Intérêts de /))).toContain('Intérêts de 4 oboles');
    fireEvent.change(sheet.getByLabelText(/^Taux annuel/), { target: { value: '2000' } });
    expect((sheet.getByRole('button', { name: 'Continuer' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it('envoie l’offre au taux, à la durée et à la garantie choisis', async () => {
    api.offerBankLoan.mockResolvedValue({ ok: true, replayed: false, data: {} });
    const sheet = await show();
    typeName(sheet, 'Alpha');
    await waitFor(() => expect(sheet.getByText('Maison trouvée : Alpha.')).toBeTruthy());
    next();
    fireEvent.change(sheet.getByLabelText(/^Principal offert/), { target: { value: '600' } });
    next();
    fireEvent.change(sheet.getByLabelText('Cité du stock'), { target: { value: 'c2' } });
    fireEvent.change(sheet.getByLabelText('Bien'), { target: { value: 'olives' } });
    fireEvent.change(sheet.getByLabelText('Quantité'), { target: { value: '40' } });
    next();
    expect(plain(sheet.getByText('Garantie', { selector: 'dt' }).closest('div'))).toContain(
      '40 Olives à Théra',
    );
    fireEvent.click(sheet.getByRole('button', { name: 'Offrir 100 drachmes' }));
    await waitFor(() =>
      expect(api.offerBankLoan).toHaveBeenCalledWith(
        {
          borrowerHouseId: 'h2',
          principal: 600,
          rateBps: 800,
          termDays: 30,
          collateral: { kind: 'stock', cityId: 'c2', goodId: 'olives', quantity: 40 },
        },
        'jeton',
        expect.any(String),
      ),
    );
    await waitFor(() => expect(callbacks.onDone).toHaveBeenCalled());
  });

  it('dit un taux refusé, feuille ouverte, et l’absence de principal prêtable', async () => {
    api.offerBankLoan.mockResolvedValue({
      ok: false,
      error: { code: 'RATE_OUT_OF_BOUNDS', message: 'x' },
    });
    const sheet = await show();
    typeName(sheet, 'Alpha');
    await waitFor(() => expect(sheet.getByText('Maison trouvée : Alpha.')).toBeTruthy());
    next();
    fireEvent.change(sheet.getByLabelText(/^Principal offert/), { target: { value: '100' } });
    next();
    fireEvent.change(sheet.getByLabelText('Quantité'), { target: { value: '5' } });
    next();
    fireEvent.click(sheet.getByRole('button', { name: /^Offrir/ }));
    await waitFor(() =>
      expect(sheet.getByRole('alert').textContent).toContain('hors des bornes du monde'),
    );
    expect(callbacks.onDone).not.toHaveBeenCalled();
    cleanup();
    const dry = await show({ ...BANK, vault: 6000 });
    typeName(dry, 'Alpha');
    await waitFor(() => expect(dry.getByText('Maison trouvée : Alpha.')).toBeTruthy());
    next();
    expect(dry.getByText(/ne peut rien prêter pour l'instant/)).toBeTruthy();
  });
  it('offre un prêt maritime : navire du port, destination, et envoi bloqué si le navire part (#1147)', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    api.offerBankLoan.mockResolvedValue({ ok: true, replayed: false, data: {} });
    const sheet = await show();
    typeName(sheet, 'Alpha');
    await waitFor(() => expect(sheet.getByText('Maison trouvée : Alpha.')).toBeTruthy());
    next();
    fireEvent.change(sheet.getByLabelText(/^Principal offert/), { target: { value: '600' } });
    next();
    fireEvent.click(sheet.getByRole('radio', { name: /^Le voyage d'un de ses navires/ }));
    const forward = sheet.getByRole('button', { name: 'Continuer' }) as HTMLButtonElement;
    expect(forward.disabled).toBe(true);
    fireEvent.click(sheet.getByRole('radio', { name: 'Navire rond à quai à Kallistè' }));
    expect(forward.disabled).toBe(true);
    fireEvent.change(sheet.getByLabelText('Destination'), { target: { value: 'c2' } });
    next();
    expect(plain(sheet.getByText('Garantie', { selector: 'dt' }).closest('div'))).toContain(
      'Navire rond à quai à Kallistè, voyage vers Théra',
    );
    const send = sheet.getByRole('button', { name: 'Offrir 100 drachmes' }) as HTMLButtonElement;
    // Relu une minute plus tard, le navire a quitté la liste : le choix est effacé, l'envoi bloqué.
    db.ships = db.ships.filter((ship) => ship.id !== 's2');
    act(() => vi.advanceTimersByTime(60_000));
    vi.useRealTimers();
    expect(sheet.getByRole('status').textContent).toMatch(/n'est plus prêt à partir de votre port/);
    expect(send.disabled).toBe(true);
    fireEvent.click(sheet.getByRole('button', { name: 'Retour' }));
    fireEvent.click(sheet.getByRole('radio', { name: 'Caboteur à quai à Kallistè' }));
    fireEvent.change(sheet.getByLabelText('Destination'), { target: { value: 'c2' } });
    next();
    fireEvent.click(send);
    await waitFor(() =>
      expect(api.offerBankLoan.mock.calls[0]?.[0]).toMatchObject({
        borrowerHouseId: 'h2',
        collateral: { kind: 'voyage', shipId: 's1', fromCityId: 'c1', toCityId: 'c2' },
      }),
    );
    expect(api.offerBankLoan).toHaveBeenCalledTimes(1);
  });

  it('un autre emprunteur n’hérite pas du navire choisi pour le premier (#1147)', async () => {
    db.houses.push({ id: 'h4', name: 'Beta' });
    const sheet = await show();
    typeName(sheet, 'Alpha');
    await waitFor(() => expect(sheet.getByText('Maison trouvée : Alpha.')).toBeTruthy());
    next();
    fireEvent.change(sheet.getByLabelText(/^Principal offert/), { target: { value: '600' } });
    next();
    fireEvent.click(sheet.getByRole('radio', { name: /^Le voyage d'un de ses navires/ }));
    fireEvent.click(sheet.getByRole('radio', { name: 'Caboteur à quai à Kallistè' }));
    fireEvent.change(sheet.getByLabelText('Destination'), { target: { value: 'c2' } });
    const forward = sheet.getByRole('button', { name: 'Continuer' }) as HTMLButtonElement;
    expect(forward.disabled).toBe(false);
    fireEvent.click(sheet.getByRole('button', { name: 'Retour' }));
    fireEvent.click(sheet.getByRole('button', { name: 'Retour' }));
    // Beta a les mêmes navires dans la base simulée : aucun n'est choisi pour elle.
    db.ships = db.ships.map((ship) => ({ ...ship, house_id: 'h4' }));
    typeName(sheet, 'Beta');
    await waitFor(() => expect(sheet.getByText('Maison trouvée : Beta.')).toBeTruthy());
    next();
    next();
    expect(sheet.getByRole('radio', { name: 'Caboteur à quai à Kallistè' })).toHaveProperty(
      'checked',
      false,
    );
    expect(forward.disabled).toBe(true);
  });

  it('offre un logement du parc public, ni à vendre ni à la banque, sans savoir à qui il est (#1173)', async () => {
    api.offerBankLoan.mockResolvedValue({ ok: true, replayed: false, data: {} });
    const sheet = await show();
    typeName(sheet, 'Alpha');
    await waitFor(() => expect(sheet.getByText('Maison trouvée : Alpha.')).toBeTruthy());
    next();
    fireEvent.change(sheet.getByLabelText(/^Principal offert/), { target: { value: '600' } });
    next();
    fireEvent.click(sheet.getByRole('radio', { name: 'Un de ses logements' }));
    expect(sheet.getByText(/le parc de la cité ne dit pas à qui est chaque logement/)).toBeTruthy();
    const forward = sheet.getByRole('button', { name: 'Continuer' }) as HTMLButtonElement;
    expect(forward.disabled).toBe(true);
    // Ni le logement que la cité vend encore (n° 3), ni celui de la maison du banquier (n° 4).
    const homes = sheet.getByLabelText('Logement') as HTMLSelectElement;
    expect([...homes.options].map((option) => option.text)).toEqual([
      'Choisir un logement',
      'Immeuble de rapport n° 2, Kallistè',
      'Maison de ville n° 7, Kallistè',
    ]);
    fireEvent.change(homes, { target: { value: 'p7' } });
    expect(forward.disabled).toBe(false);
    // Une autre cité efface le choix ; Théra n'a aucun logement détenu.
    fireEvent.change(sheet.getByLabelText('Cité du logement'), { target: { value: 'c2' } });
    expect(
      sheet.getByText('Aucune autre maison ne détient de logement dans cette cité.'),
    ).toBeTruthy();
    expect(forward.disabled).toBe(true);
    fireEvent.change(sheet.getByLabelText('Cité du logement'), { target: { value: 'c1' } });
    fireEvent.change(sheet.getByLabelText('Logement'), { target: { value: 'p7' } });
    next();
    expect(plain(sheet.getByText('Garantie', { selector: 'dt' }).closest('div'))).toContain(
      'Maison de ville n° 7, Kallistè',
    );
    expect(sheet.getByText(/que ce logement est à lui et libre, il est bloqué/)).toBeTruthy();
    fireEvent.click(sheet.getByRole('button', { name: 'Offrir 100 drachmes' }));
    await waitFor(() =>
      expect(api.offerBankLoan).toHaveBeenCalledWith(
        {
          borrowerHouseId: 'h2',
          principal: 600,
          rateBps: 800,
          termDays: 30,
          collateral: { kind: 'property', propertyId: 'p7' },
        },
        'jeton',
        expect.any(String),
      ),
    );
  });
});
