// @vitest-environment jsdom
import type { AdminShopData } from '@oikos/contracts';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { initI18n } from '../i18n';
import { Shop } from './Shop';

const adminGet = vi.hoisted(() => vi.fn());
vi.mock('../api', () => ({ adminGet }));

let i18n: Awaited<ReturnType<typeof initI18n>>;
beforeAll(async () => {
  i18n = await initI18n('fr');
});
beforeEach(() => adminGet.mockReset());
afterEach(async () => {
  cleanup();
  await i18n.changeLanguage('fr');
});

const ALICE = '00000000-0000-4000-8000-0000000754aa';
const ORDER = '01900000-0000-7000-8000-000000000754';
const data = (userId: string | null): AdminShopData => ({
  userId,
  orders: [
    {
      id: ORDER,
      userId: ALICE,
      offerId: 'patron_month',
      priceCents: 499,
      status: 'refunded',
      subscription: true,
      createdAt: '2026-11-30T10:00:00.000Z',
      settledAt: '2026-11-30T10:01:00.000Z',
      cancelledAt: null,
      refundedAt: '2026-12-01T09:00:00.000Z',
      refund: {
        requestedBy: null,
        reason: 'Achat en double',
        requestedAt: '2026-12-01T08:00:00.000Z',
      },
    },
  ],
  entitlements: [
    {
      userId: ALICE,
      entitlement: 'patron',
      orderId: ORDER,
      startsAt: '2026-11-30T10:01:00.000Z',
      endsAt: '2026-12-01T09:00:00.000Z',
      revokedAt: '2026-12-01T09:00:00.000Z',
    },
  ],
  unappliedNotices: [
    {
      noticeId: 'evt_754',
      kind: 'renewal.succeeded',
      orderId: null,
      receivedAt: '2026-12-01T10:00:00.000Z',
    },
  ],
  limit: 200,
});
const cells = (name: RegExp) =>
  within(screen.getByRole('table', { name }))
    .getAllByRole('cell')
    .map((cell) => cell.textContent);

it('commandes, droits et avis sans effet, montants en euros, en français et en anglais', async () => {
  adminGet.mockResolvedValue({ ok: true, data: data(null) });
  render(<Shop accessToken="token" />);
  expect(await screen.findByRole('table', { name: '1 commande' })).toBeTruthy();
  expect(adminGet).toHaveBeenCalledWith('shop', 'token');
  expect(cells(/commande/)).toEqual([
    ALICE,
    'patron_month',
    '4,99\u00a0€',
    'Remboursée · abonnement',
    expect.stringMatching(/^ouverte .*, payée .*, remboursée .*$/),
    expect.stringMatching(/^Demandé le .* : Achat en double$/),
  ]);
  expect(cells(/période de droit/)[3]).toMatch(/^\d/);
  expect(cells(/avis encaissé/)).toEqual([
    'Renouvellement',
    'Aucune (inconnue ou effacée)',
    expect.any(String),
  ]);
  // Chaque tableau défile au clavier, dans une région nommée : lisible à 360 px.
  expect(screen.getAllByRole('region').map((region) => region.tabIndex)).toEqual([0, 0, 0]);
  await i18n.changeLanguage('en');
  expect(await screen.findByRole('table', { name: '1 order' })).toBeTruthy();
  expect(cells(/order/)[2]).toBe('€4.99');
  expect(cells(/collected notice/)[0]).toBe('Renewal');
});

it('le filtre lit les achats d’un compte, refuse un identifiant incomplet, et revient à tous', async () => {
  adminGet.mockImplementation((path: string) =>
    Promise.resolve({ ok: true, data: data(path === 'shop' ? null : ALICE) }),
  );
  render(<Shop accessToken="token" />);
  await screen.findByRole('table', { name: '1 commande' });
  const field = screen.getByRole('textbox', { name: 'Compte' });
  fireEvent.change(field, { target: { value: 'abc' } });
  fireEvent.click(screen.getByRole('button', { name: 'Filtrer' }));
  expect(screen.getByText("Saisissez l'identifiant complet d'un compte.")).toBeTruthy();
  expect(document.activeElement).toBe(field);
  expect(adminGet).toHaveBeenCalledTimes(1);
  fireEvent.change(field, { target: { value: ` ${ALICE.toUpperCase()} ` } });
  fireEvent.submit(field.closest('form') as HTMLFormElement);
  expect(await screen.findByRole('button', { name: 'Tous les comptes' })).toBeTruthy();
  expect(adminGet).toHaveBeenLastCalledWith(`shop?userId=${ALICE}`, 'token');
  fireEvent.click(screen.getByRole('button', { name: 'Tous les comptes' }));
  await screen.findByRole('table', { name: '1 commande' });
  expect(adminGet).toHaveBeenLastCalledWith('shop', 'token');
  expect(screen.queryByRole('button', { name: 'Tous les comptes' })).toBeNull();
});

it('un refus de l’API se dit, sans tableau', async () => {
  adminGet.mockResolvedValue({ ok: false, code: 'FORBIDDEN' });
  render(<Shop accessToken="token" />);
  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(screen.queryByRole('table')).toBeNull();
});
