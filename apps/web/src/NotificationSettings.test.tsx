// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';
import en from './locales/en.json';
import fr from './locales/fr.json';

const state = vi.hoisted(() => ({
  views: {} as Record<string, object[] | null>,
  failed: false,
  sent: [] as unknown[],
  answers: [] as unknown[],
}));
vi.mock('./data', () => ({
  useRows: (view: string) => ({
    rows: state.views[view] ?? null,
    failed: state.failed,
    reload: () => Promise.resolve(null),
  }),
}));
vi.mock('./api', () => ({
  setNotificationPreferences: (input: unknown, token: string) => {
    state.sent.push([input, token]);
    return Promise.resolve(state.answers.shift());
  },
}));
vi.mock('./DeviceSubscription', () => ({ DeviceSubscription: () => null }));
const { NotificationSettings } = await import('./NotificationSettings');

async function mount(lng: 'fr' | 'en' = 'fr') {
  const instance = i18next.createInstance();
  await instance.use(initReactI18next).init({
    resources: { fr: { translation: fr }, en: { translation: en } },
    lng,
    interpolation: { escapeValue: false },
  });
  render(
    <I18nextProvider i18n={instance}>
      <NotificationSettings accessToken="jeton" />
    </I18nextProvider>,
  );
}
const all = {
  order_executed: true,
  ship_arrived: true,
  vote_opened: true,
  liturgy_assigned: true,
  loan_due: true,
  omen: true,
};
afterEach(() => {
  cleanup();
  Object.assign(state, { views: {}, failed: false, sent: [], answers: [] });
});

describe('réglages : notifications (#760)', () => {
  it('un interrupteur par type, actif tant que le type n’a jamais été réglé', async () => {
    state.views = {
      my_notification_preferences: [{ type: 'omen', enabled: false }],
      my_push_subscriptions: [{ id: 'a' }, { id: 'b' }],
    };
    await mount();
    const group = screen.getByRole('group', { name: 'Types de notification' });
    const switches = within(group).getAllByRole('switch');
    expect(switches.map((item) => [item.getAttribute('aria-checked')])).toEqual([
      ['true'],
      ['true'],
      ['true'],
      ['true'],
      ['true'],
      ['false'],
    ]);
    expect(screen.getByRole('switch', { name: 'Présage' })).toBeTruthy();
    expect(screen.getByText('2 appareils sont abonnés à ce compte.')).toBeTruthy();
  });

  it('dit qu’aucun appareil n’est abonné, en français et en anglais', async () => {
    state.views = { my_notification_preferences: [], my_push_subscriptions: [] };
    await mount('en');
    expect(
      screen.getByText('No device is subscribed to this account: nothing is sent to you.'),
    ).toBeTruthy();
    expect(screen.getByRole('switch', { name: 'Ship arrived' })).toBeTruthy();
  });

  it('couper un type envoie ce seul type, puis reprend les réglages que l’API rend, et l’annonce', async () => {
    state.views = { my_notification_preferences: [], my_push_subscriptions: [{ id: 'a' }] };
    state.answers = [{ ok: true, data: { preferences: { ...all, ship_arrived: false } } }];
    await mount();
    fireEvent.click(screen.getByRole('switch', { name: 'Navire arrivé' }));
    await waitFor(() =>
      expect(
        screen.getByRole('switch', { name: 'Navire arrivé' }).getAttribute('aria-checked'),
      ).toBe('false'),
    );
    expect(state.sent).toEqual([[{ preferences: { ship_arrived: false } }, 'jeton']]);
    expect(screen.getByRole('status').textContent).toBe('Réglage enregistré.');
    expect(screen.getByRole('switch', { name: 'Ordre exécuté' }).getAttribute('aria-checked')).toBe(
      'true',
    );
  });

  it('un refus de l’API laisse l’interrupteur où il était et le dit en alerte', async () => {
    state.views = { my_notification_preferences: [], my_push_subscriptions: [{ id: 'a' }] };
    state.answers = [{ ok: false, error: { code: 'INTERNAL', message: 'x' } }];
    await mount();
    fireEvent.click(screen.getByRole('switch', { name: 'Présage' }));
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toMatch(/n'a pas pu être enregistré/),
    );
    expect(screen.getByRole('switch', { name: 'Présage' }).getAttribute('aria-checked')).toBe(
      'true',
    );
    expect(screen.getByRole('status').textContent).toBe('');
  });

  it('une lecture en échec n’est pas prise pour des réglages par défaut', async () => {
    state.failed = true;
    await mount();
    expect(screen.getByText(/Impossible de lire vos réglages/)).toBeTruthy();
    expect(screen.queryAllByRole('switch')).toEqual([]);
  });
});
