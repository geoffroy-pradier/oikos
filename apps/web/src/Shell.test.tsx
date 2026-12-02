// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import i18next from 'i18next';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HouseProvider } from './house';
import fr from './locales/fr.json';

// Lectures simulées par vue ; sans message d'une autre maison, aucun non lu.
const views = vi.hoisted(() => ({
  rows: {} as Record<string, object[]>,
  failing: new Set<string>(),
}));
vi.mock('./data', () => ({
  useRows: (view: string) => ({
    rows: views.failing.has(view)
      ? null
      : (views.rows[view] ?? (view === 'my_birth' ? [] : [{ balance: 600 }])),
    failed: views.failing.has(view),
    reload: () => Promise.resolve(null),
  }),
}));
vi.mock('./supabase', () => ({ supabase: { auth: { signOut: vi.fn() } } }));
vi.mock('./screens/SanctionNotice', () => ({ SanctionNotice: () => null }));
vi.mock('./router', async () => ({
  ...(await import('./tabs')),
  router: { navigate: vi.fn() },
}));
const { Shell } = await import('./Shell');
const { supabase } = await import('./supabase');
const { router } = await import('./router');

async function mount(path: string) {
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
  const instance = i18next.createInstance();
  await instance.use(initReactI18next).init({
    resources: { fr: { translation: fr } },
    lng: 'fr',
    interpolation: { escapeValue: false },
  });
  const root = createRootRoute({ component: Shell });
  const page = (to: string) =>
    createRoute({ getParentRoute: () => root, path: to, component: () => <p>écran {to}</p> });
  const router = createRouter({
    routeTree: root.addChildren(
      ['/', '/carte', '/agora', '/cite', '/messages', '/comptes'].map(page),
    ),
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  const house = {
    id: 'h',
    name: 'Alcméonides',
    cityId: 'k',
    cityName: 'Kallistè',
    cityNames: {},
    accessToken: 't',
    citizenshipStatus: 'metic' as const,
    blazon: { shape: 'hoplon', tincture: 'ochre', emblem: 'owl' } as const,
  };
  render(
    <I18nextProvider i18n={instance}>
      <HouseProvider value={house}>
        <RouterProvider router={router} />
      </HouseProvider>
    </I18nextProvider>,
  );
  await screen.findByRole('navigation', { name: 'Navigation principale' });
}
afterEach(() => {
  cleanup();
  views.rows = {};
  views.failing.clear();
  window.localStorage.clear();
  delete document.documentElement.dataset['theme'];
});

/** Barre latérale (ordinateur) et barre d'onglets (téléphone) : un seul élément `nav`. */
const nav = () => screen.getByRole('navigation', { name: 'Navigation principale' });

describe('coquille : navigation', () => {
  it('marque l’onglet actif, et seulement lui', async () => {
    await mount('/agora');
    const links = within(screen.getByRole('navigation')).getAllByRole('link');
    expect(links.map((link) => link.getAttribute('aria-current'))).toEqual([
      null,
      null,
      'page',
      null,
      null,
    ]);
    expect(screen.getByRole('link', { name: 'Agora' }).className).toContain('text-primary');
  });

  it('garde Maison actif sur un écran qui en dépend', async () => {
    await mount('/comptes');
    expect(screen.getByRole('link', { name: 'Maison' }).getAttribute('aria-current')).toBe('page');
  });

  it('se parcourt au clavier : un lien tabulable par onglet, dans l’ordre', async () => {
    await mount('/');
    const names = within(screen.getByRole('navigation'))
      .getAllByRole('link')
      .map((link) => link.textContent);
    expect(names).toEqual(['Maison', 'Carte', 'Agora', 'Cité', 'Messages']);
    const links = within(screen.getByRole('navigation')).getAllByRole('link');
    expect(links.every((link) => link.getAttribute('tabindex') !== '-1')).toBe(true);
  });

  it('montre la maison, son blason et sa trésorerie dans la barre latérale', async () => {
    await mount('/');
    expect(within(nav()).getByText('Maison Alcméonides')).toBeTruthy();
    expect(within(nav()).getByText('Kallistè').parentElement?.textContent).toBe(
      'Kallistè · Métèque',
    );
    expect(within(nav()).getByText('Trésorerie').parentElement?.textContent).toContain(
      '100 drachmes',
    );
    // La marque n'est pas un lien : les cinq onglets restent les seuls liens de la navigation.
    expect(within(nav()).getByText('OIKOS')).toBeTruthy();
  });

  it('montre sur téléphone un en-tête compact : maison, cité et heure de jeu, Réglages', async () => {
    await mount('/');
    const header = screen.getByRole('banner');
    expect(within(header).getByText('Maison Alcméonides')).toBeTruthy();
    expect(header.querySelector('time')?.parentElement?.textContent).toMatch(
      /^Kallistè · \d{2}:\d{2}$/,
    );
    expect(within(header).getByRole('button', { name: 'Réglages' })).toBeTruthy();
  });
});

describe('coquille : clic sur une notification (#760)', () => {
  it('ouvre l’écran que le service worker indique, sans recharger, et rien d’autre', async () => {
    const listeners = new Set<(event: MessageEvent) => void>();
    Object.defineProperty(window.navigator, 'serviceWorker', {
      configurable: true,
      value: {
        addEventListener: (_: string, listener: (event: MessageEvent) => void) =>
          listeners.add(listener),
        removeEventListener: (_: string, listener: (event: MessageEvent) => void) =>
          listeners.delete(listener),
      },
    });
    try {
      await mount('/');
      const send = (data: unknown) =>
        listeners.forEach((listener) => listener({ data } as MessageEvent));
      send({ type: 'oikos:open-screen', path: '/agora' });
      send({ type: 'oikos:open-screen', path: 'https://evil.test/' });
      expect(vi.mocked(router.navigate).mock.calls).toEqual([[{ to: '/agora' }]]);
      cleanup();
      expect(listeners.size).toBe(0);
    } finally {
      Reflect.deleteProperty(window.navigator, 'serviceWorker');
      vi.mocked(router.navigate).mockClear();
    }
  });
});

describe('coquille : non lus', () => {
  it('l’onglet Messages porte le nombre de non lus, dit en clair, sans rien marquer lu', async () => {
    const at = '2026-11-20T10:00:00Z';
    views.rows = {
      my_channels: [
        {
          id: 'c',
          kind: 'city',
          world_id: 'w',
          city_id: 'k',
          other_house_id: null,
          created_at: at,
        },
      ],
      channel_messages: ['m1', 'm2', 'm3'].map((id, index) => ({
        id,
        channel_id: 'c',
        house_id: index === 2 ? 'h' : 'autre',
        body: 'Salut',
        created_at: at,
        hidden_at: null,
      })),
    };
    await mount('/');
    const link = within(nav()).getByRole('link', { name: 'Messages, 2 non lus' });
    expect(link.textContent).toContain('2');
    expect(window.localStorage.length).toBe(0);
  });

  const alert = (id: string, created: string, readAt: string | null = null) => ({
    id,
    type: 'omen',
    params: { days: 2 },
    created_at: created,
    read_at: readAt,
  });

  it('les notifications pas encore vues comptent avec les messages, une fois vues elles ne comptent plus (#760)', async () => {
    views.rows = {
      my_notifications: [
        alert('a', '2026-12-01T10:00:00Z'),
        alert('b', '2026-12-01T11:00:00Z'),
        alert('c', '2026-12-01T12:00:00Z', '2026-12-01T12:01:00Z'),
      ],
    };
    await mount('/');
    expect(within(nav()).getByRole('link', { name: 'Messages, 2 non lus' })).toBeTruthy();
    cleanup();
    // La liste a été montrée sur cet appareil après la première : seule la seconde reste non lue.
    window.localStorage.setItem(
      'oikos.notifications.read.h',
      String(Date.parse('2026-12-01T10:30:00Z')),
    );
    await mount('/');
    expect(within(nav()).getByRole('link', { name: 'Messages, 1 non lu' })).toBeTruthy();
  });

  const unreadMessages = () => ({
    my_channels: [
      {
        id: 'c',
        kind: 'city',
        world_id: 'w',
        city_id: 'k',
        other_house_id: null,
        created_at: '2026-11-20T10:00:00Z',
      },
    ],
    channel_messages: ['m1', 'm2'].map((id) => ({
      id,
      channel_id: 'c',
      house_id: 'autre',
      body: 'Salut',
      created_at: '2026-11-20T10:00:00Z',
      hidden_at: null,
    })),
  });

  it('une lecture des notifications en échec ne retire rien aux messages non lus (#760)', async () => {
    views.rows = unreadMessages();
    views.failing.add('my_notifications');
    await mount('/');
    expect(within(nav()).getByRole('link', { name: 'Messages, 2 non lus' })).toBeTruthy();
  });

  it('une ligne de notification illisible est ignorée : elle ne compte pas parmi les non lus (#760)', async () => {
    views.rows = { ...unreadMessages(), my_notifications: [{ id: 'illisible' }] };
    await mount('/');
    expect(within(nav()).getByRole('link', { name: 'Messages, 2 non lus' })).toBeTruthy();
  });

  it('sans non lu, ni pastille ni texte', async () => {
    await mount('/');
    expect(within(nav()).getByRole('link', { name: 'Messages' }).textContent).toBe('Messages');
  });
});

describe('coquille : réglages', () => {
  it('la feuille s’ouvre au bouton, se referme à Échap et rend le foyer au bouton', async () => {
    await mount('/');
    const button = within(nav()).getByRole('button', { name: 'Réglages' });
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('dialog')).toBeNull();
    button.focus();
    fireEvent.click(button);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    const sheet = screen.getByRole('dialog', { name: 'Réglages' });
    expect(within(sheet).getByRole('radiogroup', { name: 'Thème' })).toBeTruthy();
    expect(within(sheet).getByLabelText('Langue')).toHaveProperty('value', 'fr');
    expect(within(sheet).getByRole('region', { name: 'Naissance déclarée' })).toBeTruthy();
    expect(within(sheet).getByRole('button', { name: 'Se déconnecter' })).toBeTruthy();
    fireEvent.keyDown(sheet, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(button);
  });

  it('la langue choisie dans les Réglages part au compte, avec le jeton de la session (#756)', async () => {
    const fetchImpl = vi.fn<typeof fetch>(
      async () => new Response(JSON.stringify({ ok: true, data: { locale: 'en' } })),
    );
    vi.stubGlobal('fetch', fetchImpl);
    await mount('/');
    fireEvent.click(within(screen.getByRole('banner')).getByRole('button', { name: 'Réglages' }));
    fireEvent.change(screen.getByLabelText('Langue'), { target: { value: 'en' } });
    const sent = () =>
      fetchImpl.mock.calls
        .filter(([url]) => String(url).startsWith('/api/commands/'))
        .map(([url, init]) => [url, init?.body, new Headers(init?.headers).get('authorization')]);
    await vi.waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()).toEqual([['/api/commands/account.setLocale', '{"locale":"en"}', 'Bearer t']]);
    vi.unstubAllGlobals();
  });

  it('thème clair, sombre ou celui de l’appareil : appliqué et mémorisé', async () => {
    await mount('/');
    fireEvent.click(within(screen.getByRole('banner')).getByRole('button', { name: 'Réglages' }));
    const radio = (name: string) => screen.getByRole('radio', { name });
    // Rien de mémorisé : le thème de l'appareil est le choix en cours.
    expect(radio('Appareil').getAttribute('aria-checked')).toBe('true');
    fireEvent.click(radio('Sombre'));
    expect(radio('Sombre').getAttribute('aria-checked')).toBe('true');
    expect(document.documentElement.dataset['theme']).toBe('dark');
    expect(window.localStorage.getItem('oikos.theme')).toBe('dark');
    // Appareil en clair (`matchMedia` du montage) : le thème suit, la mémoire est effacée.
    fireEvent.click(radio('Appareil'));
    expect(document.documentElement.dataset['theme']).toBe('light');
    expect(window.localStorage.getItem('oikos.theme')).toBeNull();
  });

  it('la déconnexion ferme la session et revient à l’accueil', async () => {
    await mount('/agora');
    fireEvent.click(within(nav()).getByRole('button', { name: 'Réglages' }));
    fireEvent.click(screen.getByRole('button', { name: 'Se déconnecter' }));
    expect(router.navigate).toHaveBeenCalledWith({ to: '/' });
    expect(supabase.auth.signOut).toHaveBeenCalled();
  });
});
