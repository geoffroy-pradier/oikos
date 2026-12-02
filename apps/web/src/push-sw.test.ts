import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { NOTIFICATION_TYPES } from '@oikos/contracts';
import { describe, expect, it } from 'vitest';
import { GROUPED_PATH, NOTIFICATION_PATHS } from './notification-paths';

// Le service worker (`public/push-sw.js`) est joué tel quel, dans un `self` simulé.
const source = readFileSync(new URL('../public/push-sw.js', import.meta.url), 'utf8');

type Listener = (event: unknown) => void;
interface Client {
  url: string;
  focus: () => Promise<void>;
  postMessage: (message: unknown) => void;
}
const elsewhere: Client = { url: 'https://autre.test/', focus: async () => {}, postMessage() {} };

function load(clients: Client[]) {
  const listeners = new Map<string, Listener>();
  const shown: { title: string; options: Record<string, unknown> }[] = [];
  const opened: string[] = [];
  const self = {
    location: { origin: 'https://oikos.test' },
    addEventListener: (type: string, listener: Listener) => listeners.set(type, listener),
    registration: {
      showNotification: async (title: string, options: Record<string, unknown>) =>
        void shown.push({ title, options }),
    },
    clients: {
      matchAll: async () => clients,
      openWindow: async (path: string) => void opened.push(path),
    },
  };
  vm.runInNewContext(source, { self, URL, Object });
  /** Joue l'événement et attend ce que le service worker a gardé en vie (`waitUntil`). */
  const fire = async (type: string, event: object) => {
    let waited: Promise<unknown> = Promise.resolve();
    listeners.get(type)?.({
      ...event,
      waitUntil: (promise: Promise<unknown>) => (waited = promise),
    });
    await waited;
  };
  const push = (read: () => unknown) => fire('push', { data: { json: read } });
  const paths = () => shown.map((item) => (item.options['data'] as { path: string }).path);
  return { shown, opened, fire, push, paths };
}
function click(world: ReturnType<typeof load>, data: unknown) {
  let closed = 0;
  return world
    .fire('notificationclick', { notification: { close: () => (closed += 1), data } })
    .then(() => closed);
}

describe('service worker : notifications push (#760)', () => {
  it('affiche le titre et le texte composés par le moteur, et garde l’écran à ouvrir', async () => {
    const world = load([]);
    await world.push(() => ({ type: 'ship_arrived', title: 'Navire arrivé', body: 'À quai.' }));
    expect(world.shown).toEqual([
      {
        title: 'Navire arrivé',
        options: expect.objectContaining({
          body: 'À quai.',
          tag: 'ship_arrived',
          data: { path: '/carte' },
        }),
      },
    ]);
  });

  it('chaque type a le même écran que le client, et l’envoi regroupé mène à l’onglet Messages', async () => {
    const world = load([]);
    for (const type of NOTIFICATION_TYPES)
      await world.push(() => ({ type, title: 't', body: 'b' }));
    await world.push(() => ({ type: 'grouped', title: 'OIKOS', body: '7 nouvelles.' }));
    expect(world.paths()).toEqual([
      ...NOTIFICATION_TYPES.map((type) => NOTIFICATION_PATHS[type]),
      GROUPED_PATH,
    ]);
  });

  it('un envoi illisible ou inconnu s’affiche quand même, sans écran particulier', async () => {
    const world = load([]);
    await world.push(() => {
      throw new Error('pas du JSON');
    });
    await world.fire('push', { data: null });
    await world.push(() => ({ type: 'constructor', title: 42, body: ['x'] }));
    expect(
      world.shown.map(({ title, options }) => [title, options['body'], options['data']]),
    ).toEqual(Array(3).fill(['OIKOS', '', { path: '/' }]));
  });

  it('au clic, la notification se ferme et une page ouverte reçoit l’écran à montrer', async () => {
    const messages: unknown[] = [];
    let focused = 0;
    const open = {
      ...elsewhere,
      url: 'https://oikos.test/cite',
      focus: async () => void (focused += 1),
      postMessage: (m: unknown) => messages.push(m),
    };
    const world = load([elsewhere, open]);
    expect(await click(world, { path: '/agora' })).toBe(1);
    expect([focused, messages, world.opened]).toEqual([
      1,
      [{ type: 'oikos:open-screen', path: '/agora' }],
      [],
    ]);
  });

  it('sans page du jeu ouverte, le clic ouvre une fenêtre ; une adresse hors du jeu est ignorée', async () => {
    const world = load([elsewhere]);
    for (const data of [
      { path: '/cite/liturgie' },
      { path: 'https://evil.test/' },
      { path: '//evil.test' },
      null,
    ])
      await click(world, data);
    expect(world.opened).toEqual(['/cite/liturgie', '/', '/', '/']);
  });
});
