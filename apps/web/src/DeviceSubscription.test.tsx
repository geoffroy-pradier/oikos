// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import en from './locales/en.json';
import fr from './locales/fr.json';

const initial = () => ({
  support: 'supported',
  permission: 'default',
  asked: 0,
  local: false as boolean | { endpoint: string; unsubscribe: () => void },
  browser: null as object | null,
  sent: [] as unknown[],
  answers: [] as unknown[],
});
const state = vi.hoisted(() => ({}) as ReturnType<typeof initial>);
vi.mock('./push-config', () => ({ vapidPublicKey: () => new Uint8Array(65) }));
vi.mock('./push-device', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  pushSupport: () => state.support,
  localSubscription: () => Promise.resolve(state.local || null),
  subscribeHere: () => Promise.resolve(state.browser),
}));
vi.mock('./api', () => ({
  subscribeDevice: (input: unknown) => {
    state.sent.push(input);
    return Promise.resolve(state.answers.shift());
  },
  unsubscribeDevice: (input: unknown) => {
    state.sent.push(input);
    return Promise.resolve(state.answers.shift());
  },
}));
const { DeviceSubscription } = await import('./DeviceSubscription');

const browser = {
  toJSON: () => ({ endpoint: 'https://push.test/abc', keys: { p256dh: 'P', auth: 'A' } }),
};
async function mount(lng: 'fr' | 'en' = 'fr', devices = 1) {
  const instance = i18next.createInstance();
  await instance.use(initReactI18next).init({
    resources: { fr: { translation: fr }, en: { translation: en } },
    lng,
    interpolation: { escapeValue: false },
  });
  const changed = vi.fn();
  render(
    <I18nextProvider i18n={instance}>
      <DeviceSubscription accessToken="jeton" devices={devices} onChanged={changed} />
    </I18nextProvider>,
  );
  return changed;
}
const enable = () => screen.findByRole('button', { name: /^(Activer|Turn on)/ });
beforeEach(() => {
  Object.assign(state, initial());
  vi.stubGlobal('Notification', {
    get permission() {
      return state.permission;
    },
    requestPermission: () => (state.asked++, Promise.resolve(state.permission)),
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('réglages : abonnement de cet appareil (#760)', () => {
  it.each([
    ['unsupported', 'default', 'Ce navigateur ne gère pas les notifications.'],
    ['unconfigured', 'default', 'Les notifications ne sont pas disponibles sur ce serveur.'],
    ['supported', 'denied', "Le navigateur refuse les notifications d'OIKOS : autorisez-les"],
  ])(
    '%s, autorisation %s : l’écran le dit, sans bouton ni demande',
    async (support, permission, text) => {
      Object.assign(state, { support, permission });
      await mount();
      expect(screen.getByText(new RegExp(text.replace(' :', '\\s:')))).toBeTruthy();
      expect(screen.queryByRole('button')).toBeNull();
      expect(state.asked).toBe(0);
    },
  );

  it('l’autorisation n’est demandée que sur le geste du joueur, puis l’appareil est abonné', async () => {
    Object.assign(state, { browser, answers: [{ ok: true, data: { subscriptionId: 's' } }] });
    const changed = await mount();
    const button = await enable();
    expect(button.getAttribute('aria-describedby')).toBe('settings-device-state');
    expect(state.asked).toBe(0);
    state.permission = 'granted';
    fireEvent.click(button);
    await screen.findByRole('button', { name: 'Désactiver sur cet appareil' });
    expect(screen.getByText('Cet appareil est abonné.')).toBeTruthy();
    expect(state.sent).toEqual([
      {
        endpoint: 'https://push.test/abc',
        keys: { p256dh: 'P', auth: 'A' },
        device: expect.any(String),
      },
    ]);
    expect(screen.getByRole('status').textContent).toBe('Cet appareil est maintenant abonné.');
    expect([state.asked, changed.mock.calls.length]).toEqual([1, 1]);
  });

  it('refusée au navigateur, l’autorisation est dite ; une fenêtre fermée laisse réessayer', async () => {
    await mount();
    state.permission = 'denied';
    fireEvent.click(await enable());
    await screen.findByText(/Le navigateur refuse les notifications/);
    cleanup();
    state.permission = 'default';
    await mount();
    fireEvent.click(await enable());
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/pas été donnée/));
    await enable();
    expect(state.sent).toEqual([]);
  });

  it('un service push refusé par l’API, une panne ou aucun service worker : non abonné, et dit', async () => {
    state.permission = 'granted';
    state.answers = [
      { ok: false, error: { code: 'PUSH_SERVICE_NOT_ALLOWED', message: 'x' } },
      { ok: false, error: { code: 'INTERNAL', message: 'x' } },
    ];
    await mount('en');
    for (const [saved, said] of [
      [browser, "This browser's notification service is not accepted."],
      [browser, 'The subscription could not be changed. Try again.'],
      [null, 'The app is not ready yet: reload the page and try again.'],
    ] as const) {
      state.browser = saved;
      fireEvent.click(await enable());
      await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(said));
    }
    expect(screen.getByText('This device is not subscribed.')).toBeTruthy();
  });

  it('désactiver retire l’abonnement du compte, puis celui du navigateur', async () => {
    const unsubscribe = vi.fn();
    Object.assign(state, {
      permission: 'granted',
      local: { endpoint: 'https://push.test/abc', unsubscribe },
      answers: [
        { ok: true, data: { removed: true } },
        { ok: false, error: { code: 'INTERNAL' } },
      ],
    });
    const changed = await mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Désactiver sur cet appareil' }));
    await enable();
    expect(state.sent).toEqual([{ endpoint: 'https://push.test/abc' }]);
    expect([unsubscribe.mock.calls.length, changed.mock.calls.length]).toEqual([1, 1]);
    expect(screen.getByRole('status').textContent).toBe("Cet appareil n'est plus abonné.");
  });

  it('un retrait refusé par l’API laisse l’appareil abonné et le dit', async () => {
    const unsubscribe = vi.fn();
    Object.assign(state, {
      permission: 'granted',
      local: { endpoint: 'https://push.test/abc', unsubscribe },
      answers: [{ ok: false, error: { code: 'INTERNAL', message: 'x' } }],
    });
    await mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Désactiver sur cet appareil' }));
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toMatch(/n'a pas pu être modifié/),
    );
    expect(unsubscribe).not.toHaveBeenCalled();
    expect(screen.getByText('Cet appareil est abonné.')).toBeTruthy();
  });

  it('un appareil que le compte ne connaît plus se propose de nouveau à l’abonnement', async () => {
    Object.assign(state, { permission: 'granted', local: true });
    await mount('fr', 0);
    await enable();
    expect(screen.getByText("Cet appareil n'est pas abonné.")).toBeTruthy();
  });
});
