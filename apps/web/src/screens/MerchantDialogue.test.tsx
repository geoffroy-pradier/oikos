// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HouseProvider } from '../house';
import en from '../locales/en.json';
import fr from '../locales/fr.json';
import type { MerchantOffer } from '../merchants';

// Dialogue avec un marchand (#747) : lecture et commande simulées, rendu seul.
const OFFER = '01900000-0000-7000-8000-0000000000a1';
const state = vi.hoisted(() => ({ rows: [] as unknown[] | null, reload: vi.fn() }));
const api = vi.hoisted(() => ({ writeToMerchant: vi.fn() }));
vi.mock('../api', () => api);
vi.mock('../data', () => ({
  useRows: () => ({ rows: state.rows, failed: state.rows === null, reload: state.reload }),
}));
const { MerchantDialogue } = await import('./MerchantDialogue');

const offer: MerchantOffer = {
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
};
const row = (extra = {}) => ({
  id: 'd1',
  offer_id: OFFER,
  status: 'answered',
  reply: 'Voyons ce que valent vos jarres.',
  price_oboles: 20,
  quantity: 10,
  refusal: null,
  created_at: '2999-01-01T10:00:00+00:00',
  ...extra,
});
const plain = (node: HTMLElement | null) => node?.textContent?.replace(/\p{Zs}/gu, ' ');
const onUse = vi.fn();

async function show(lng: 'fr' | 'en' = 'fr') {
  const instance = i18next.createInstance();
  await instance.use(initReactI18next).init({
    resources: { fr: { translation: fr }, en: { translation: en } },
    lng,
    interpolation: { escapeValue: false },
  });
  const house = { id: 'h1', name: 'Test', cityId: 'c1', accessToken: 'jeton', cityName: 'K' };
  return render(
    <I18nextProvider i18n={instance}>
      <HouseProvider value={{ ...house, cityNames: { c1: 'K' }, citizenshipStatus: 'citizen' }}>
        <MerchantDialogue offer={offer} onUse={onUse} />
      </HouseProvider>
    </I18nextProvider>,
  );
}

beforeEach(() => {
  state.rows = [];
  state.reload.mockReset();
  state.reload.mockResolvedValue([]);
  api.writeToMerchant.mockReset();
  onUse.mockReset();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('dialogue avec un marchand (#747)', () => {
  it('dit que l’IA ne décide d’aucun prix, et envoie le message sous une clé', async () => {
    api.writeToMerchant.mockResolvedValue({
      ok: true,
      replayed: false,
      data: { dialogueId: 'd1', offerId: OFFER, submittedAt: '2999-01-01T10:00:00.000Z' },
    });
    await show();
    expect(screen.getByText(/elle ne décide d'aucun prix/)).toBeTruthy();
    const field = screen.getByLabelText('Votre message') as HTMLTextAreaElement;
    fireEvent.change(field, { target: { value: 'Je vous vends 10 jarres à 20 oboles pièce.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Envoyer le message' }));
    await waitFor(() =>
      expect(api.writeToMerchant).toHaveBeenCalledWith(
        { offerId: OFFER, text: 'Je vous vends 10 jarres à 20 oboles pièce.' },
        'jeton',
        expect.any(String),
      ),
    );
    await waitFor(() => expect(field.value).toBe(''));
    expect(state.reload).toHaveBeenCalled();
  });

  it('montre la proposition lue avec son total, la réplique comme texte d’ambiance, et la reprend', async () => {
    state.rows = [row()];
    await show();
    expect(screen.getByText('Voyons ce que valent vos jarres.')).toBeTruthy();
    expect(screen.getByText(/ne conclut rien et ne fixe aucun prix/)).toBeTruthy();
    // Le prix est par unité : 10 × 20 oboles = 200 oboles, dit avant tout envoi.
    expect(plain(screen.getByText(/^Proposition lue/))).toContain(
      "10 Huile d'olive à 3 drachmes 2 oboles l'unité, soit 33 drachmes 2 oboles en tout.",
    );
    fireEvent.click(screen.getByRole('button', { name: 'Reprendre dans le formulaire' }));
    expect(onUse).toHaveBeenCalledWith({ priceOboles: 20, quantity: 10 });
  });

  it('dit pourquoi aucune proposition n’a été lue, selon le refus du code', async () => {
    state.rows = [row({ reply: null, price_oboles: null, quantity: null, refusal: 'AMBIGUOUS' })];
    await show('en');
    expect(screen.getByText(/numbers in your message are ambiguous/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Use it in the form' })).toBeNull();
  });

  it('IA coupée ou quota atteint : le dit, sans plus proposer d’écrire', async () => {
    api.writeToMerchant.mockResolvedValue({
      ok: false,
      error: { code: 'AI_UNAVAILABLE', message: 'x' },
    });
    await show();
    fireEvent.change(screen.getByLabelText('Votre message'), { target: { value: 'Bonjour' } });
    fireEvent.click(screen.getByRole('button', { name: 'Envoyer le message' }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('IA est coupée'));
    expect(screen.getByRole('status').textContent).toContain(
      'formulaire de contre-offre reste ouvert',
    );
    expect(screen.queryByLabelText('Votre message')).toBeNull();
    // Le refus ne ferme pas l'offre pour toujours : « Réessayer » rend le champ, que l'API juge au message suivant.
    fireEvent.click(screen.getByRole('button', { name: 'Réessayer' }));
    expect(screen.getByLabelText('Votre message')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Votre message'), { target: { value: 'Encore' } });
    fireEvent.click(screen.getByRole('button', { name: 'Envoyer le message' }));
    await waitFor(() => expect(api.writeToMerchant).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByLabelText('Votre message')).toBeNull());
  });

  it('un refus `AI_UNAVAILABLE` déjà lu en base le dit aussi', async () => {
    state.rows = [
      row({ reply: null, price_oboles: null, quantity: null, refusal: 'AI_UNAVAILABLE' }),
    ];
    await show();
    expect(screen.getByRole('status').textContent).toContain('IA est coupée');
  });

  it('un message en attente se relit à la main et à intervalle, sans second message', async () => {
    vi.useFakeTimers();
    state.rows = [row({ status: 'pending', reply: null, price_oboles: null, quantity: null })];
    await show();
    expect(screen.queryByLabelText('Votre message')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Relire la réponse' }));
    expect(state.reload).toHaveBeenCalledTimes(1);
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(state.reload).toHaveBeenCalledTimes(2);
  });

  it('refuse d’envoyer un message vide', async () => {
    await show();
    fireEvent.click(screen.getByRole('button', { name: 'Envoyer le message' }));
    expect(api.writeToMerchant).not.toHaveBeenCalled();
  });
});
