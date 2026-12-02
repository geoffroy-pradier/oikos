// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HouseProvider } from '../house';
import fr from '../locales/fr.json';

// Mes achats (9, #755) : droits en cours, abonnement et sa résiliation, export des comptes.
const state = vi.hoisted(() => ({
  cancel: vi.fn(),
  rights: [] as unknown[],
  setCosmetic: vi.fn(),
  worn: null as string | null,
}));
vi.mock('../api', () => ({
  COMMAND_SUCCEEDED_EVENT: 'oikos:command-succeeded',
  cancelShopSubscription: state.cancel,
  setHouseCosmetic: state.setCosmetic,
}));
// Le vrai bouton d'export lit les droits Mécène par `useRows` : seule la lecture est simulée.
vi.mock('../data', () => ({
  useRows: (view: string) => ({
    rows: view === 'house_cosmetics' ? [{ blazon: state.worn, frame: null }] : state.rights,
    failed: false,
    reload: () => Promise.resolve([]),
  }),
}));
const { ShopMine } = await import('./ShopMine');

const FAR = '2999-01-01T00:00:00Z';
const period = (entitlement: string, ends_at: string | null, order_id: string | null = null) => ({
  entitlement,
  starts_at: '2026-01-01T00:00:00Z',
  ends_at,
  order_id,
});
const order = (cancelled_at: string | null) => ({
  id: 'o1',
  status: 'paid',
  cancelled_at,
  refunded_at: null,
});
const changed = vi.fn();
async function show(periods: ReturnType<typeof period>[], orders: ReturnType<typeof order>[] = []) {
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
        <ShopMine periods={periods} orders={orders} onChanged={changed} />
      </HouseProvider>
    </I18nextProvider>,
  );
}
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  state.rights = [];
  state.worn = null;
});

describe('Mes achats (#755)', () => {
  it('sans droit en cours, le dit ; un droit fini n’est pas listé', async () => {
    await show([period('blazon_star', '2026-02-01T00:00:00Z')]);
    expect(screen.getByText(fr.shop.mine.noRights)).toBeTruthy();
    expect(screen.queryByRole('button', { name: fr.shop.mine.cancel })).toBeNull();
  });

  it('l’abonnement montre sa fin et se résilie après confirmation, le droit courant jusqu’à sa fin', async () => {
    state.cancel.mockResolvedValue({ ok: true, data: { endsAt: FAR }, replayed: false });
    await show([period('patron', FAR, 'o1')], [order(null)]);
    fireEvent.click(screen.getByRole('button', { name: fr.shop.mine.cancel }));
    expect(state.cancel).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: fr.shop.mine.cancelConfirm }));
    await waitFor(() => expect(state.cancel).toHaveBeenCalledWith('jeton', expect.any(String)));
    await waitFor(() => expect(changed).toHaveBeenCalled());
  });

  it('un abonnement résilié le dit et n’offre plus de résiliation', async () => {
    await show([period('patron', FAR, 'o1')], [order('2026-12-01T00:00:00Z')]);
    expect(screen.getByText(/Abonnement résilié/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: fr.shop.mine.cancel })).toBeNull();
  });

  it('un refus de résiliation est dit, sans relire', async () => {
    state.cancel.mockResolvedValue({ ok: false, error: { code: 'NO_SUBSCRIPTION', message: 'x' } });
    await show([period('patron', FAR, 'o1')], [order(null)]);
    fireEvent.click(screen.getByRole('button', { name: fr.shop.mine.cancel }));
    fireEvent.click(await screen.findByRole('button', { name: fr.shop.mine.cancelConfirm }));
    // La boîte se ferme : le refus se lit sur l'écran, il ne reste pas caché dessous.
    expect(await screen.findByText(fr.shop.errors.NO_SUBSCRIPTION)).toBeTruthy();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(changed).not.toHaveBeenCalled();
  });

  it('un abonnement sans date de fin ne casse pas l’écran', async () => {
    await show([period('patron', null, 'o1')], [order(null)]);
    expect(
      screen.getByText(fr.shop.mine.renews.replace('{{date}}', fr.shop.mine.noEnd)),
    ).toBeTruthy();
  });

  it('l’export des comptes n’est offert qu’au Mécène', async () => {
    const exportButton = () => screen.queryByRole('button', { name: fr.accounts.export.action });
    await show([]);
    expect(exportButton()).toBeNull();
    cleanup();
    state.rights = [{ starts_at: '2026-01-01T00:00:00Z', ends_at: FAR }];
    await show([period('patron', FAR, 'o1')], [order(null)]);
    expect(exportButton()).not.toBeNull();
  });

  it('le choix du blason ne propose que les cosmétiques possédés et envoie l’emplacement', async () => {
    state.setCosmetic.mockResolvedValue({ ok: true, data: {}, replayed: false });
    await show([period('blazon_star', null), period('frame_laurel', '2026-02-01T00:00:00Z')]);
    expect(screen.getByRole('radio', { name: fr.cosmetics.blazon_star })).toBeTruthy();
    expect(screen.queryByRole('radio', { name: fr.cosmetics.blazon_lyre })).toBeNull();
    expect(screen.getByText(fr.shop.mine.none.frame)).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: fr.cosmetics.blazon_star }));
    await waitFor(() =>
      expect(state.setCosmetic).toHaveBeenCalledWith(
        { slot: 'blazon', cosmetic: 'blazon_star' },
        'jeton',
      ),
    );
  });

  it('revenir au dessin de la fondation envoie un cosmétique nul', async () => {
    state.worn = 'blazon_star';
    state.setCosmetic.mockResolvedValue({ ok: true, data: {}, replayed: false });
    await show([period('blazon_star', null)]);
    fireEvent.click(screen.getByRole('radio', { name: fr.shop.mine.foundation }));
    await waitFor(() =>
      expect(state.setCosmetic).toHaveBeenCalledWith({ slot: 'blazon', cosmetic: null }, 'jeton'),
    );
  });
});
