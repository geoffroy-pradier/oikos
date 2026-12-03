// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HouseProvider } from '../house';
import en from '../locales/en.json';
import fr from '../locales/fr.json';
import type { MerchantOffer } from '../merchants';

// Feuille de négociation (#747) : commande espionnée, rendue seule.
const api = vi.hoisted(() => ({ counterMerchant: vi.fn() }));
vi.mock('../api', () => api);
// Dialogue de l'offre (lu par `MerchantDialogue`) : une réponse du marchand, avec sa proposition lue.
const dialogues = vi.hoisted(() => ({ rows: [] as unknown[] }));
// Négociation en vigueur et tours du jour (#1233) : `null` tant que rien n'est lu, ou après un échec (`failed`).
const reads = vi.hoisted(() => ({
  negotiation: null as { dialogueOpen: boolean; roundsPerDay: number | null } | null,
  negotiationFailed: false,
  rounds: [] as unknown[] | null,
}));
vi.mock('../data', () => ({
  useRows: (view: string) => {
    const rows = view === 'my_merchant_rounds' ? reads.rounds : dialogues.rows;
    return { rows, failed: rows === null, reload: () => Promise.resolve(rows) };
  },
  useMerchantNegotiationRules: () => ({
    rules: reads.negotiation,
    failed: reads.negotiationFailed,
    reload: () => Promise.resolve(),
  }),
}));
const { MerchantNegotiateSheet } = await import('./MerchantNegotiateSheet');

const OFFER = '01900000-0000-7000-8000-0000000000a1';
const offer = (extra: Partial<MerchantOffer> = {}): MerchantOffer => ({
  id: OFFER,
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
const answer = (extra = {}) => ({
  ok: true,
  replayed: false,
  data: {
    outcome: 'refused',
    nextPriceOboles: 14,
    roundsLeft: 2,
    quantity: 10,
    priceOboles: 20,
    trade: null,
    ...extra,
  },
});

async function show(
  props: { offer?: MerchantOffer; free?: number; treasury?: number } = {},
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
        <MerchantNegotiateSheet
          offer={props.offer ?? offer()}
          cityName="Kallistè"
          free={props.free ?? 25}
          treasury={props.treasury ?? 600}
          {...callbacks}
        />
      </HouseProvider>
    </I18nextProvider>,
  );
  return within(screen.getByRole('dialog'));
}
const next = () => fireEvent.click(screen.getByRole('button', { name: /^(Continuer|Continue)$/ }));
async function propose(sheet: ReturnType<typeof within>, quantity: string, price: string) {
  fireEvent.change(sheet.getByLabelText(/^Quantité vendue/), { target: { value: quantity } });
  fireEvent.change(sheet.getByLabelText(/^Prix proposé par unité/), { target: { value: price } });
  next();
  fireEvent.click(sheet.getByRole('button', { name: /^Proposer/ }));
}

beforeEach(() => {
  api.counterMerchant.mockReset();
  dialogues.rows = [];
  reads.negotiation = { dialogueOpen: true, roundsPerDay: 3 };
  reads.negotiationFailed = false;
  reads.rounds = [];
  api.counterMerchant.mockResolvedValue(answer());
  for (const fn of Object.values(callbacks)) fn.mockClear();
});
afterEach(cleanup);

describe('feuille de négociation avec un marchand (#747)', () => {
  it('montre le total chiffré avant l’envoi, puis envoie le prix par unité proposé', async () => {
    const sheet = await show();
    fireEvent.change(sheet.getByLabelText(/^Quantité vendue/), { target: { value: '10' } });
    fireEvent.change(sheet.getByLabelText(/^Prix proposé par unité/), { target: { value: '20' } });
    next();
    // 10 unités à 20 oboles l'unité : 200 oboles en tout, et non 20.
    expect(plain(sheet.getByText('Total reçu').closest('div'))).toContain('33 drachmes 2 oboles');
    expect(plain(sheet.getByText(/^Vous proposez de vendre/))).toContain(
      "3 drachmes 2 oboles l'unité",
    );
    fireEvent.click(sheet.getByRole('button', { name: /^Proposer 33 drachmes 2 oboles$/ }));
    await waitFor(() =>
      expect(api.counterMerchant).toHaveBeenCalledWith(
        { offerId: OFFER, quantity: 10, priceOboles: 20 },
        'jeton',
        expect.any(String),
      ),
    );
  });

  it('refusé : le marchand répond par un texte écrit à la main, son prix suivant et les tours restants', async () => {
    const sheet = await show();
    await propose(sheet, '10', '20');
    await waitFor(() =>
      expect(sheet.getByRole('status').textContent).toContain("Non, c'est trop peu"),
    );
    expect(plain(sheet.getByRole('status'))).toContain("2 oboles l'unité");
    expect(sheet.getByText("Il vous reste 2 tours aujourd'hui sur cette offre.")).toBeTruthy();
    expect(callbacks.onClose).not.toHaveBeenCalled();
    expect(callbacks.onRefused).toHaveBeenCalled();
    // Nouvelle proposition : le formulaire repart du prix suivant du marchand.
    fireEvent.click(sheet.getByRole('button', { name: 'Nouvelle proposition' }));
    expect((sheet.getByLabelText(/^Prix proposé par unité/) as HTMLInputElement).value).toBe('14');
    // Les tours restants sont ceux de la réponse, pas ceux de la lecture faite à l'ouverture (trois).
    expect(sheet.getByText("Il vous reste 2 tours aujourd'hui sur cette offre.")).toBeTruthy();
  });

  it('dernier tour du jour : texte propre, aucun prix suivant, plus de nouvelle proposition', async () => {
    api.counterMerchant.mockResolvedValue(answer({ nextPriceOboles: null, roundsLeft: 0 }));
    const sheet = await show();
    await propose(sheet, '10', '20');
    await waitFor(() => expect(sheet.getByRole('status').textContent).toContain('Assez marchandé'));
    expect(sheet.getByText(/^Plus aucun tour aujourd'hui/)).toBeTruthy();
    expect(sheet.queryByRole('button', { name: 'Nouvelle proposition' })).toBeNull();
  });

  it('acceptée : la feuille se ferme et le marché est annoncé avec le texte du marchand', async () => {
    api.counterMerchant.mockResolvedValue(
      answer({ outcome: 'accepted', nextPriceOboles: null, roundsLeft: 2, trade: { oboles: 200 } }),
    );
    const sheet = await show({}, 'en');
    fireEvent.change(sheet.getByLabelText(/^Quantity sold/), { target: { value: '10' } });
    fireEvent.change(sheet.getByLabelText(/^Proposed price per unit/), { target: { value: '20' } });
    next();
    fireEvent.click(sheet.getByRole('button', { name: /^Propose/ }));
    await waitFor(() => expect(callbacks.onClose).toHaveBeenCalled());
    const message = callbacks.onDone.mock.calls[0]?.[0] ?? '';
    expect(message).toContain('Done, and may the gods look kindly on us.');
    expect(message).toContain('10 Olive oil');
  });

  it('plus de tour : le refus est dit dans la feuille, qui garde le formulaire', async () => {
    api.counterMerchant.mockResolvedValue({
      ok: false,
      error: { code: 'NEGOTIATION_CLOSED', message: 'x' },
    });
    const sheet = await show();
    await propose(sheet, '10', '20');
    await waitFor(() =>
      expect(sheet.getAllByRole('alert').map((alert) => alert.textContent)).toContainEqual(
        expect.stringContaining('ne négocie plus cette offre'),
      ),
    );
    expect(callbacks.onRefused).toHaveBeenCalled();
    expect(sheet.getByRole('button', { name: /^Proposer/ })).toBeTruthy();
  });

  it('une quantité au-delà du stock libre n’est pas proposable', async () => {
    const sheet = await show();
    fireEvent.change(sheet.getByLabelText(/^Quantité vendue/), { target: { value: '26' } });
    fireEvent.change(sheet.getByLabelText(/^Prix proposé par unité/), { target: { value: '20' } });
    expect((screen.getByRole('button', { name: 'Continuer' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it('sans stock libre ni trésorerie, dit pourquoi au lieu d’un Continuer sans explication', async () => {
    let sheet = await show({ free: 0 });
    expect(
      sheet.getByText("Vous n'avez aucun stock libre de Huile d'olive à Kallistè."),
    ).toBeTruthy();
    expect(sheet.queryByLabelText(/^Quantité vendue/)).toBeNull();
    cleanup();
    sheet = await show({ offer: offer({ side: 'sell' }), treasury: 0 });
    expect(sheet.getByText(/^Votre trésorerie ne couvre pas une unité/)).toBeTruthy();
  });

  it('reprend dans le formulaire la proposition lue dans un message, avec son total avant l’envoi', async () => {
    dialogues.rows = [
      {
        id: 'd1',
        offer_id: OFFER,
        status: 'answered',
        reply: 'Voyons cela.',
        price_oboles: 20,
        quantity: 10,
        refusal: null,
        created_at: '2999-01-01T10:00:00+00:00',
      },
    ];
    const sheet = await show();
    fireEvent.click(sheet.getByText('Écrire au marchand'));
    fireEvent.click(sheet.getByRole('button', { name: 'Reprendre dans le formulaire' }));
    expect((sheet.getByLabelText(/^Quantité vendue/) as HTMLInputElement).value).toBe('10');
    expect((sheet.getByLabelText(/^Prix proposé par unité/) as HTMLInputElement).value).toBe('20');
    next();
    expect(plain(sheet.getByText('Total reçu').closest('div'))).toContain('33 drachmes 2 oboles');
    // Rien n'est envoyé tant que le joueur ne confirme pas : l'IA ne conclut rien.
    expect(api.counterMerchant).not.toHaveBeenCalled();
  });
});

const ROUNDS = (rounds: number, extra = {}) => ({
  house_id: 'h1',
  offer_id: OFFER,
  rounds,
  ...extra,
});
const DIALOGUE = /^(Écrire au marchand|Write to the merchant)$/;

describe('usage IA et tours restants dès l’ouverture (#1233)', () => {
  it('dit les tours qui restent aujourd’hui sur l’offre, ceux de sa maison seulement', async () => {
    reads.rounds = [
      ROUNDS(1),
      ROUNDS(2, { offer_id: 'autre-offre' }),
      ROUNDS(2, { house_id: 'autre-maison' }),
    ];
    const sheet = await show();
    expect(sheet.getByText("Il vous reste 2 tours aujourd'hui sur cette offre.")).toBeTruthy();
    expect(sheet.getByLabelText(/^Quantité vendue/)).toBeTruthy();
    cleanup();
    reads.rounds = [ROUNDS(2)];
    const english = await show({}, 'en');
    expect(english.getByText('You have 1 round left today on this offer.')).toBeTruthy();
  });

  it('plus aucun tour : la feuille le dit d’emblée, sans formulaire ni dialogue', async () => {
    reads.rounds = [ROUNDS(3)];
    let sheet = await show();
    expect(sheet.getByText(/^Plus aucun tour aujourd'hui sur cette offre/)).toBeTruthy();
    expect(sheet.queryByLabelText(/^Quantité vendue/)).toBeNull();
    expect(sheet.queryByText(DIALOGUE)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Continuer' })).toBeNull();
    cleanup();
    // Une version nouvelle a réduit les tours sous ceux déjà joués : aucun, jamais un nombre négatif.
    reads.negotiation = { dialogueOpen: true, roundsPerDay: 2 };
    reads.rounds = [ROUNDS(3)];
    sheet = await show();
    expect(sheet.getByText(/^Plus aucun tour aujourd'hui/)).toBeTruthy();
    expect(sheet.queryByText(/-1/)).toBeNull();
  });

  it('usage coupé : pas de champ de dialogue, le formulaire de contre-offre reste entier', async () => {
    reads.negotiation = { dialogueOpen: false, roundsPerDay: 3 };
    const sheet = await show({}, 'en');
    expect(sheet.queryByText(DIALOGUE)).toBeNull();
    expect(sheet.queryByRole('textbox')).toBeNull();
    expect(sheet.getByText('You have 3 rounds left today on this offer.')).toBeTruthy();
    fireEvent.change(sheet.getByLabelText(/^Quantity sold/), { target: { value: '10' } });
    fireEvent.change(sheet.getByLabelText(/^Proposed price per unit/), { target: { value: '20' } });
    next();
    fireEvent.click(sheet.getByRole('button', { name: /^Propose/ }));
    await waitFor(() => expect(api.counterMerchant).toHaveBeenCalled());
  });

  it('usage ouvert : le dialogue est proposé au-dessus du formulaire', async () => {
    const sheet = await show();
    expect(sheet.getByText(DIALOGUE)).toBeTruthy();
  });

  it('pas de dialogue avant la lecture : le champ n’apparaît pas pour disparaître ensuite', async () => {
    reads.negotiation = null;
    const sheet = await show();
    expect(sheet.queryByText(DIALOGUE)).toBeNull();
    expect(sheet.queryByText(/^Il vous reste/)).toBeNull();
    expect(sheet.getByLabelText(/^Quantité vendue/)).toBeTruthy();
  });

  it('lectures en échec : rien n’est retiré ni annoncé, l’API juge seule', async () => {
    reads.negotiation = null;
    reads.negotiationFailed = true;
    reads.rounds = null;
    const sheet = await show();
    expect(sheet.getByText(DIALOGUE)).toBeTruthy();
    expect(sheet.queryByText(/^Il vous reste|^Plus aucun tour/)).toBeNull();
    expect(sheet.getByLabelText(/^Quantité vendue/)).toBeTruthy();
    cleanup();
    // Règles lues, tours illisibles : aucun compte annoncé, le formulaire reste.
    reads.negotiation = { dialogueOpen: false, roundsPerDay: 3 };
    reads.negotiationFailed = false;
    reads.rounds = [{ house_id: 'h1', offer_id: OFFER, rounds: -1 }];
    const unread = await show();
    expect(unread.queryByText(/^Il vous reste|^Plus aucun tour/)).toBeNull();
    expect(unread.getByLabelText(/^Quantité vendue/)).toBeTruthy();
  });

  it('sans négociation dans la configuration en vigueur : la feuille le dit, sans formulaire', async () => {
    reads.negotiation = { dialogueOpen: true, roundsPerDay: null };
    const sheet = await show();
    expect(sheet.getByText(/^Ce marchand ne marchande pas en ce moment/)).toBeTruthy();
    expect(sheet.queryByLabelText(/^Quantité vendue/)).toBeNull();
    expect(sheet.queryByText(DIALOGUE)).toBeNull();
  });
});
