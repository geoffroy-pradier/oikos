// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConflictRules } from '../conflicts';
import { HouseProvider } from '../house';
import en from '../locales/en.json';
import fr from '../locales/fr.json';

// Feuille de contribution à un conflit (#1297) : lectures et commande espionnées, feuille rendue seule.
const CONFLICT = '3f2b8c1e-0d4a-4b7e-9a51-6c2d7e8f9a10';
const SHIP_A = '5a1d3c70-0b2e-4f6a-8c91-2e7d4b6a9c01';
const SHIP_B = '6b2e4d81-1c3f-4a7b-9da2-3f8e5c7bad12';
const state = vi.hoisted(() => ({
  views: {} as Record<string, unknown[] | null>,
  columns: {} as Record<string, string>,
  classes: [] as unknown[],
  reload: vi.fn(() => Promise.resolve(null)),
  contribute: vi.fn(),
}));
vi.mock('../data', () => ({
  useRows: (view: string, columns: string) => {
    state.columns[view] = columns;
    const rows = view in state.views ? (state.views[view] ?? null) : [];
    return { rows, failed: rows === null, reload: state.reload };
  },
  useShipRules: () => ({ rules: { classes: state.classes }, failed: false, reload: state.reload }),
}));
vi.mock('../api', () => ({ contributeToConflict: state.contribute }));
const { ContributionSheet } = await import('./ContributionSheet');

const rules: ConflictRules = {
  tributeShareBps: 500,
  honorGain: 40,
  supplies: [
    { goodId: 'wheat', referencePriceOboles: 3 },
    { goodId: 'olive_oil', referencePriceOboles: 10 },
  ],
};
const plain = (node: HTMLElement | null) => node?.textContent?.replace(/\p{Zs}/gu, ' ');
const callbacks = {
  onClose: vi.fn(),
  onContributed: vi.fn((_message: string) => Promise.resolve()),
  onRefused: vi.fn(() => Promise.resolve()),
};

async function show(language: 'fr' | 'en' = 'fr') {
  const instance = i18next.createInstance();
  await instance.use(initReactI18next).init({
    resources: { fr: { translation: fr }, en: { translation: en } },
    lng: language,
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
        value={{ ...house, cityNames: { c1: 'Kallistè' }, citizenshipStatus: 'citizen' }}
      >
        <ContributionSheet
          conflictId={CONFLICT}
          kindName="Embargo"
          rules={rules}
          open
          {...callbacks}
        />
      </HouseProvider>
    </I18nextProvider>,
  );
  return within(
    screen.getByRole('dialog', {
      name: language === 'fr' ? 'Contribuer au conflit' : 'Contribute to the conflict',
    }),
  );
}
const next = () => fireEvent.click(screen.getByRole('button', { name: /^(Continuer|Continue)$/ }));
const continueButton = () =>
  screen.getByRole('button', { name: /^(Continuer|Continue)$/ }) as HTMLButtonElement;

beforeEach(() => {
  state.views = {
    my_treasury: [{ balance: 1000 }],
    // Le blé : 20 en stock dont 5 réservés par une vente, soit 15 libres ; l'huile : rien de libre.
    my_inventories: [
      { good_id: 'wheat', quantity: 20, reserved: 5 },
      { good_id: 'olive_oil', quantity: 4, reserved: 4 },
    ],
    my_ships: [
      { id: SHIP_A, class_id: 'trireme', docked_city_id: 'c1', laid_up_at: null },
      { id: SHIP_B, class_id: 'trireme', docked_city_id: null, laid_up_at: null },
    ],
  };
  state.classes = [{ id: 'trireme', capacityUnits: 0, purchaseCostOboles: 600 }];
  state.reload.mockClear();
  state.contribute.mockReset();
  state.contribute.mockResolvedValue({
    ok: true,
    replayed: false,
    data: { valueOboles: 730, galleyShipIds: [SHIP_A] },
  });
  for (const callback of Object.values(callbacks)) callback.mockClear();
});
afterEach(cleanup);

describe('feuille de contribution (#1297)', () => {
  it('monnaie, vivres libres, galère à quai, récapitulatif, puis la valeur vue est envoyée', async () => {
    const sheet = await show();
    // Étape 1 : la borne est la trésorerie.
    expect(plain(sheet.getByText(/^De 0 à /))).toContain('De 0 à 1 000 oboles');
    fireEvent.change(sheet.getByLabelText(/^Oboles à verser/), { target: { value: '100' } });
    next();
    // Étape 2 : seul le blé est libre, pour sa part non réservée.
    expect(sheet.queryByLabelText(/^Huile/)).toBeNull();
    const wheat = sheet.getByLabelText(/^Blé \(15 en stock libre, /);
    fireEvent.change(wheat, { target: { value: '16' } });
    expect(sheet.getByText(/dépasse votre stock libre/)).toBeTruthy();
    expect(continueButton().disabled).toBe(true);
    fireEvent.change(wheat, { target: { value: '10' } });
    expect(continueButton().disabled).toBe(false);
    next();
    // Étape 3 : une seule galère, celle qui est à quai.
    expect(sheet.getAllByRole('checkbox')).toHaveLength(1);
    fireEvent.click(sheet.getByRole('checkbox'));
    next();
    // Récapitulatif : 100 + 10 × 3 + 600 = 730 oboles.
    expect([...sheet.getAllByRole('definition')].map((dd) => plain(dd))).toEqual([
      '16 drachmes 4 oboles',
      '5 drachmes',
      '100 drachmes',
      '121 drachmes 4 oboles',
      '+40',
    ]);
    expect(sheet.getByText(/secret/)).toBeTruthy();
    fireEvent.click(sheet.getByRole('button', { name: /^Verser 121 drachmes 4 oboles$/ }));
    await waitFor(() => expect(callbacks.onContributed).toHaveBeenCalledTimes(1));
    expect(state.contribute.mock.calls[0]?.slice(0, 2)).toEqual([
      {
        conflictId: CONFLICT,
        oboles: 100,
        supplies: [{ goodId: 'wheat', quantity: 10 }],
        galleyShipIds: [SHIP_A],
        expectedValueOboles: 730,
      },
      'jeton',
    ]);
    expect(callbacks.onClose).toHaveBeenCalledTimes(1);
    expect(
      plain({ textContent: String(callbacks.onContributed.mock.calls[0]?.[0]) } as HTMLElement),
    ).toBe('Contribution versée : 121 drachmes 4 oboles pour votre camp.');
  });

  it('plus d’oboles que la trésorerie : l’erreur est dite, rien n’avance', async () => {
    const sheet = await show();
    fireEvent.change(sheet.getByLabelText(/^Oboles à verser/), { target: { value: '1001' } });
    const field = sheet.getByLabelText(/^Oboles à verser/);
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(
      plain(
        document.getElementById(field.getAttribute('aria-describedby')?.split(' ').pop() ?? ''),
      ),
    ).toContain('dépasse votre trésorerie');
    expect(continueButton().disabled).toBe(true);
  });

  it.each(['1,5', '-3', '12abc'])(
    'la saisie « %s » n’est pas un entier positif : champ invalide, Continuer inactif, erreur dite',
    async (typed) => {
      const sheet = await show();
      const field = sheet.getByLabelText(/^Oboles à verser/);
      fireEvent.change(field, { target: { value: typed } });
      expect(field.getAttribute('aria-invalid')).toBe('true');
      expect(sheet.getByText(/nombre entier positif/)).toBeTruthy();
      expect(continueButton().disabled).toBe(true);
    },
  );

  it.each([
    ['1,5', /nombre entier positif/],
    ['-3', /nombre entier positif/],
    ['16', /dépasse votre stock libre/],
  ])(
    'vivres : la saisie « %s » est refusée sur le champ, Continuer inactif',
    async (typed, error) => {
      const sheet = await show();
      next();
      const field = sheet.getByLabelText(/^Blé/);
      fireEvent.change(field, { target: { value: typed } });
      expect(field.getAttribute('aria-invalid')).toBe('true');
      expect(sheet.getByText(error)).toBeTruthy();
      expect(continueButton().disabled).toBe(true);
    },
  );

  it('une galère engagée disparaît de la liste proposée après l’envoi', async () => {
    state.contribute.mockResolvedValue({
      ok: true,
      replayed: false,
      data: { valueOboles: 600, galleyShipIds: [SHIP_A] },
    });
    const sheet = await show();
    next();
    next();
    fireEvent.click(sheet.getByRole('checkbox'));
    next();
    fireEvent.click(sheet.getByRole('button', { name: /^Verser / }));
    await waitFor(() => expect(callbacks.onContributed).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(sheet.queryByRole('checkbox')).toBeNull());
    expect(plain(sheet.getByText(/^Engagée dans un conflit en cours/))).toContain('trireme n° 1');
  });

  it('une galère engagée dans un conflit en cours n’est pas proposée, et la feuille dit laquelle (#1327)', async () => {
    const SHIP_C = '7c3f5e92-2d40-4b8c-8eb3-4a9f6d8cbe23';
    state.views['my_ships'] = [
      {
        id: SHIP_A,
        class_id: 'trireme',
        docked_city_id: 'c1',
        laid_up_at: null,
        engaged_conflict_id: CONFLICT,
      },
      {
        id: SHIP_C,
        class_id: 'trireme',
        docked_city_id: 'c1',
        laid_up_at: null,
        engaged_conflict_id: null,
      },
    ];
    const sheet = await show();
    expect(state.columns['my_ships']?.split(', ')).toContain('engaged_conflict_id');
    next();
    next();
    // Seule la seconde trière, libre, se coche ; la première est nommée comme engagée.
    expect(sheet.getAllByRole('checkbox')).toHaveLength(1);
    expect(sheet.getByRole('checkbox', { name: /^trireme n° 2/ })).toBeTruthy();
    expect(plain(sheet.getByText(/^Engagée dans un conflit en cours/))).toBe(
      "Engagée dans un conflit en cours, elle n'est pas proposée : trireme n° 1.",
    );
  });

  it('toutes les galères engagées : aucune n’est proposée, toutes sont nommées', async () => {
    state.views['my_ships'] = [
      {
        id: SHIP_A,
        class_id: 'trireme',
        docked_city_id: 'c1',
        laid_up_at: null,
        engaged_conflict_id: CONFLICT,
      },
      {
        id: SHIP_B,
        class_id: 'trireme',
        docked_city_id: 'c1',
        laid_up_at: null,
        engaged_conflict_id: CONFLICT,
      },
    ];
    const sheet = await show('en');
    next();
    next();
    expect(sheet.queryByRole('checkbox')).toBeNull();
    expect(sheet.getByText(/^No docked, manned galley/)).toBeTruthy();
    expect(plain(sheet.getByText(/^Engaged in a conflict/))).toBe(
      'Engaged in a conflict in progress, they are not offered: trireme no. 1 and trireme no. 2.',
    );
  });

  it('sans rien choisir, le récapitulatif le dit et la confirmation reste inactive', async () => {
    const sheet = await show();
    next();
    next();
    next();
    expect(sheet.getByText(/Il n'y a rien à verser/)).toBeTruthy();
    expect((sheet.getByRole('button', { name: /^Verser / }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect(state.contribute).not.toHaveBeenCalled();
  });

  it('sans vivre libre ni galère à quai, chaque étape le dit', async () => {
    state.views['my_inventories'] = [];
    state.views['my_ships'] = [
      { id: SHIP_B, class_id: 'trireme', docked_city_id: null, laid_up_at: null },
    ];
    const sheet = await show();
    next();
    expect(sheet.getByText(/Aucun vivre accepté n'est libre/)).toBeTruthy();
    next();
    expect(sheet.getByText(/Aucune galère à quai et armée/)).toBeTruthy();
    expect(sheet.queryByRole('checkbox')).toBeNull();
  });

  it('une valeur changée est refusée en mots : rien n’est versé, la feuille reste ouverte et relit', async () => {
    state.contribute.mockResolvedValue({
      ok: false,
      error: { code: 'VALUE_CHANGED', message: 'x' },
    });
    const sheet = await show();
    fireEvent.change(sheet.getByLabelText(/^Oboles à verser/), { target: { value: '10' } });
    next();
    next();
    next();
    fireEvent.click(sheet.getByRole('button', { name: /^Verser / }));
    await waitFor(() =>
      expect(sheet.getByRole('alert').textContent).toContain(
        'La valeur de votre contribution a changé',
      ),
    );
    expect(callbacks.onRefused).toHaveBeenCalledTimes(1);
    expect(callbacks.onClose).not.toHaveBeenCalled();
    expect(callbacks.onContributed).not.toHaveBeenCalled();
  });

  it('une galère déjà engagée est refusée en mots', async () => {
    state.contribute.mockResolvedValue({
      ok: false,
      error: { code: 'SHIP_ENGAGED', message: 'x' },
    });
    const sheet = await show();
    next();
    next();
    fireEvent.click(sheet.getByRole('checkbox'));
    next();
    fireEvent.click(sheet.getByRole('button', { name: /^Verser / }));
    await waitFor(() =>
      expect(sheet.getByRole('alert').textContent).toContain('engagée dans un conflit'),
    );
  });

  it('sans réponse, la même intention repart sous la même clé ; une autre saisie prend une clé neuve', async () => {
    state.contribute.mockResolvedValue({ ok: false, error: { code: 'INTERNAL', message: 'x' } });
    const sheet = await show();
    fireEvent.change(sheet.getByLabelText(/^Oboles à verser/), { target: { value: '10' } });
    next();
    next();
    next();
    const give = () => fireEvent.click(sheet.getByRole('button', { name: /^Verser / }));
    give();
    await waitFor(() => expect(state.contribute).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect((sheet.getByRole('button', { name: /^Verser / }) as HTMLButtonElement).disabled).toBe(
        false,
      ),
    );
    give();
    await waitFor(() => expect(state.contribute).toHaveBeenCalledTimes(2));
    expect(state.contribute.mock.calls[1]?.[2]).toBe(state.contribute.mock.calls[0]?.[2]);
  });

  it('en anglais : étapes, bornes et récapitulatif sont traduits', async () => {
    const sheet = await show('en');
    expect(sheet.getByText(/^From 0 to 1,000 oboles/)).toBeTruthy();
    fireEvent.change(sheet.getByLabelText(/^Oboles to give/), { target: { value: '12' } });
    next();
    next();
    next();
    expect(sheet.getByText('Value for your camp')).toBeTruthy();
    expect(sheet.getByRole('button', { name: /^Give 2 drachmas/ })).toBeTruthy();
  });
});
