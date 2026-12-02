import { expect, test, type Page } from '@playwright/test';

// Service worker des notifications (#760), joué par le vrai navigateur sur la construction de production : il
// montre l'envoi du moteur et, au clic, donne l'écran visé à la page ouverte. Sans compte : le service worker sert
// aussi l'écran de connexion. Les événements `push` et `notificationclick` sont déclenchés dans le service worker
// même, et l'affichage du système (soumis à la permission du navigateur) est remplacé par un relevé.
test.describe('service worker des notifications', () => {
  test.use({ serviceWorkers: 'allow' });

  async function ready(page: Page) {
    await page.goto('/');
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
      if (!navigator.serviceWorker.controller)
        await new Promise((resolve) =>
          navigator.serviceWorker.addEventListener('controllerchange', resolve, { once: true }),
        );
      const received: unknown[] = [];
      Object.assign(window, { __messages: received });
      navigator.serviceWorker.addEventListener('message', (event) =>
        received.push(event.data as unknown),
      );
    });
    const worker = page
      .context()
      .serviceWorkers()
      .find((candidate) => candidate.url().endsWith('/sw.js'));
    if (!worker) throw new Error('service worker introuvable');
    await worker.evaluate(() => {
      const shown: unknown[] = [];
      Object.assign(self, { __shown: shown });
      Object.defineProperty(self, 'registration', {
        configurable: true,
        value: {
          showNotification: (
            title: string,
            options: { body: string; tag: string; data: unknown },
          ) => shown.push({ title, body: options.body, tag: options.tag, data: options.data }),
        },
      });
    });
    return worker;
  }

  test('affiche l’envoi du moteur avec l’écran visé, et un clic le donne à la page ouverte', async ({
    page,
  }) => {
    const worker = await ready(page);
    const shown = await worker.evaluate(async () => {
      const { PushEvent } = globalThis as unknown as {
        PushEvent: new (type: string, init: { data: string }) => Event;
      };
      const push = new PushEvent('push', {
        data: JSON.stringify({
          type: 'ship_arrived',
          title: 'Navire arrivé',
          body: 'Votre navire est à quai à Elaia.',
        }),
      });
      self.dispatchEvent(push);
      return (self as unknown as { __shown: unknown[] }).__shown;
    });
    expect(shown).toEqual([
      {
        title: 'Navire arrivé',
        body: 'Votre navire est à quai à Elaia.',
        tag: 'ship_arrived',
        data: { path: '/carte' },
      },
    ]);

    // Le clic du système : la notification se ferme, la page du jeu reçoit l'écran à ouvrir, sans nouvelle fenêtre.
    const closed = await worker.evaluate(async () => {
      let closes = 0;
      const click = Object.assign(new Event('notificationclick'), {
        notification: { close: () => (closes += 1), data: { path: '/carte' } },
        waitUntil: (promise: Promise<unknown>) => (
          Object.assign(self, { __click: promise }),
          promise
        ),
      });
      self.dispatchEvent(click);
      await (self as unknown as { __click: Promise<unknown> }).__click;
      return closes;
    });
    expect(closed).toBe(1);
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { __messages: unknown[] }).__messages))
      .toEqual([{ type: 'oikos:open-screen', path: '/carte' }]);
    expect(page.context().pages()).toHaveLength(1);
  });
});
