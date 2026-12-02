// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HouseProvider } from '../house';
import en from '../locales/en.json';
import fr from '../locales/fr.json';

// Onglet Messages (#274) : lectures et abonnements simulés (`chat-fake.ts`).
vi.mock('./HouseLink', () => import('./house-link-mock'));
vi.mock('../supabase', () => ({ supabase: {} }));
// Les liens du routeur, sans routeur : l'adresse visée suffit aux tests.
vi.mock('@tanstack/react-router', () => ({
  Link: ({
    to,
    children,
    onClick,
  }: {
    to: string;
    children: React.ReactNode;
    onClick?: () => void;
  }) => (
    <a href={to} onClick={onClick}>
      {children}
    </a>
  ),
}));
// Un intervalle de relecture réglé autrement que la valeur livrée : l'écran dit celui de la configuration.
vi.mock('@oikos/config/client', () => ({
  CLIENT_SETTINGS: {
    updateCheckMinutes: 60,
    chatPollSeconds: 42,
    chatSafetyRereadSeconds: 120,
    notificationsListed: 50,
  },
}));
vi.mock('../data', async () => ({
  useRows: (await import('../chat-fake')).useFakeRows,
  useClockRules: () => ({ rules: null }),
}));
vi.mock('../chat-live', async () => ({
  chatTopics: (city: string | null, house: string) =>
    city === null ? null : [`chat:${city}`, `house:${house}`],
  useChatLive: (await import('../chat-fake')).useFakeChatLive,
}));
const { at, fake, messageRow, resetFake } = await import('../chat-fake');
const { MessagesScreen } = await import('./Messages');

async function show(language: 'fr' | 'en' = 'fr') {
  const instance = i18next.createInstance();
  await instance.use(initReactI18next).init({
    resources: { fr: { translation: fr }, en: { translation: en } },
    lng: language,
    interpolation: { escapeValue: false },
  });
  const house = { id: 'h1', name: 'Test', cityId: 'c1', accessToken: 't', cityName: 'Kallistè' };
  render(
    <I18nextProvider i18n={instance}>
      <HouseProvider
        value={{ ...house, cityNames: { c1: 'Kallistè' }, citizenshipStatus: 'metic' }}
      >
        <MessagesScreen />
      </HouseProvider>
    </I18nextProvider>,
  );
}
beforeEach(() => {
  localStorage.clear();
  resetFake();
});
afterEach(cleanup);
const channelButton = (name: RegExp) => screen.getByRole('button', { name });
const shown = () =>
  within(screen.getByRole('list', { name: fr.messages.list }))
    .getAllByRole('listitem')
    .map((item) => [
      item.querySelector('.font-semibold')?.textContent,
      item.querySelector('time')?.getAttribute('dateTime'),
      item.children[1]?.textContent,
    ]);

describe('onglet Messages (#274)', () => {
  it('le canal de la cité ouvert d’abord, ses messages nommés et datés, un message masqué dit tel', async () => {
    await show();
    expect(channelButton(/^Canal de Kallistè/).getAttribute('aria-current')).toBe('true');
    expect(screen.getByRole('heading', { level: 2, name: 'Canal de Kallistè' })).toBeTruthy();
    expect(shown()).toEqual([
      ['Bacchiades', '2026-11-17T10:02:00.000Z', 'Texte m1'],
      ['Votre maison', '2026-11-17T10:03:00.000Z', 'Texte m2'],
      ['Bacchiades', '2026-11-17T10:04:00.000Z', fr.messages.hidden],
    ]);
  });

  it('« Nouvelle conversation » est l’action de l’en-tête, à droite du titre', async () => {
    await show();
    const title = screen.getByRole('heading', { level: 1, name: fr.tabs.messages.label });
    const header = title.closest<HTMLElement>('[data-slot="page-header"]');
    if (!header) throw new Error('en-tête');
    const action = within(header).getByRole('button', { name: fr.messages.newConversationOpen });
    expect(action.closest('[data-slot="page-header-action"]')?.parentElement).toBe(header);
  });

  it('les non lus de chaque canal et leur total, en texte ; ouvrir une conversation la montre et la lit', async () => {
    await show();
    const direct = channelButton(/^Conversation avec Philaïdes/);
    expect(direct.textContent).toBe('Conversation avec Philaïdes2 messages non lus');
    expect(screen.getByText('2 messages non lus', { selector: 'p' })).toBeTruthy();
    fireEvent.click(direct);
    expect(direct.getAttribute('aria-current')).toBe('true');
    expect(channelButton(/^Canal de Kallistè/).getAttribute('aria-current')).toBeNull();
    expect(shown().map(([, , body]) => body)).toEqual(['Texte d1', 'Texte d2']);
    expect(direct.textContent).toBe('Conversation avec Philaïdes');
    // Un message arrivé ailleurs, relu à la diffusion suivante.
    fake.messages.push(messageRow('m4', 'city', 'h3', 7));
    await act(async () => fake.signal());
    expect(channelButton(/^Canal de Kallistè/).textContent).toBe(
      'Canal de Kallistè1 message non lu',
    );
  });

  it('un message masqué en direct perd son texte à la diffusion du masquage (#532)', async () => {
    await show();
    expect(shown().map(([, , body]) => body)).toContain('Texte m2');
    // La base masque le message ; la diffusion ne porte que le canal, l'écran relit.
    const index = fake.messages.findIndex((row) => row['id'] === 'm2');
    fake.messages[index] = messageRow('m2', 'city', 'h1', 3, true);
    await act(async () => fake.signal('city'));
    expect(shown().map(([, , body]) => body)).not.toContain('Texte m2');
    expect(shown().filter(([, , body]) => body === fr.messages.hidden)).toHaveLength(2);
  });

  it('sans Realtime, l’écran dit qu’il relit à l’intervalle réglé ; en direct, il se tait (fr et en)', async () => {
    fake.live = 'polling';
    await show();
    expect(screen.getAllByRole('status')[0]?.textContent).toBe(
      "Les messages ne viennent plus en direct : l'écran les relit toutes les 42 secondes.",
    );
    cleanup();
    await show('en');
    expect(screen.getAllByRole('status')[0]?.textContent).toBe(
      'Messages no longer arrive live: the screen rereads them every 42 seconds.',
    );
    cleanup();
    fake.live = 'live';
    await show('en');
    expect(screen.getAllByRole('status')[0]?.textContent).toBe('');
    expect(channelButton(/^Kallistè channel/)).toBeTruthy();
  });

  it('un canal sans message le dit ; une lecture en échec se dit et se relit', async () => {
    fake.messages = [];
    await show();
    expect(screen.getByText(fr.messages.none)).toBeTruthy();
    cleanup();
    fake.channels = null;
    await show();
    expect(screen.getByRole('alert').textContent).toBe(fr.app.loadFailed);
    expect(screen.getByRole('button', { name: fr.app.retry })).toBeTruthy();
  });

  it('sur téléphone : la liste d’abord, un canal n’est lu que montré ; le retour rend le foyer au canal', async () => {
    const wide = window.matchMedia;
    window.matchMedia = ((media: string) => ({
      matches: false,
      media,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    })) as unknown as typeof window.matchMedia;
    try {
      await show();
      const city = channelButton(/^Canal de Kallistè/);
      // La liste montrée, le canal de la cité n'est pas marqué lu.
      expect(city.textContent).toMatch(/non lus?$/);
      fireEvent.click(city);
      expect(document.activeElement).toBe(
        screen.getByRole('heading', { level: 2, name: 'Canal de Kallistè' }),
      );
      expect(city.textContent).toBe('Canal de Kallistè');
      fireEvent.click(screen.getByRole('button', { name: /^Canaux, 2 messages non lus$/ }));
      expect(document.activeElement).toBe(city);
    } finally {
      window.matchMedia = wide;
    }
  });

  // Format des dates suivant la langue du compte (#757).
  it('en anglais : l’heure des messages suit la langue, non le français', async () => {
    await show('en');
    const label = (language: string) =>
      new Intl.DateTimeFormat(language, { dateStyle: 'short', timeStyle: 'short' }).format(
        new Date('2026-11-17T10:02:00.000Z'),
      );
    const times = screen.getAllByRole('listitem').flatMap((item) => {
      const time = item.querySelector('time');
      return time ? [time.textContent] : [];
    });
    expect(times).toContain(label('en'));
    expect(label('en')).not.toBe(label('fr'));
    expect(times).not.toContain(label('fr'));
  });
});

describe('notifications de l’onglet Messages (#760)', () => {
  const alert = (id: string, minute: number, type: string, params: object, read = false) => ({
    id,
    type,
    params,
    created_at: at(minute),
    read_at: read ? at(minute + 1) : null,
  });
  const entry = () => screen.getByRole('button', { name: /^Notifications/ });

  it('la liste dit les non lus, la feuille montre chaque notification et les marque vues', async () => {
    fake.notifications = [
      alert('n1', 8, 'ship_arrived', { city: 'elaia' }),
      alert('n2', 9, 'omen', { days: 1 }),
      alert('n3', 7, 'loan_due', { outstanding: 50, days: 3 }, true),
    ];
    const events: string[] = [];
    window.addEventListener('oikos:notifications-read', () => events.push('vue'));
    await show();
    expect(entry().textContent).toBe('Notifications2 non lues');
    entry().focus();
    fireEvent.click(entry());
    const sheet = screen.getByRole('dialog', { name: 'Notifications' });
    const items = within(
      within(sheet).getByRole('list', { name: 'Notifications reçues' }),
    ).getAllByRole('listitem');
    expect(items.map((item) => item.querySelector('p')?.textContent)).toEqual([
      'PrésageNouvelle',
      'Navire arrivéNouvelle',
      "Échéance d'un prêt",
    ]);
    expect(items[0]?.textContent).toContain(
      "Un présage pèse sur votre maison : il s'accomplira demain.",
    );
    expect(items[1]?.textContent).toContain('Votre navire est à quai à Elaia.');
    expect(
      within(items[1] as HTMLElement)
        .getByRole('link', { name: "Voir l'écran" })
        .getAttribute('href'),
    ).toBe('/carte');
    // Montrée, la liste est vue : plus de non lus, la navigation en est avertie.
    expect(events).not.toEqual([]);
    expect(entry().textContent).toBe('Notifications');
    expect(localStorage.getItem('oikos.notifications.read.h1')).toBe(String(Date.parse(at(9))));
    fireEvent.keyDown(sheet, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(entry());
  });

  it('sans notification, ou en anglais, ou en échec : la feuille le dit', async () => {
    await show();
    fireEvent.click(entry());
    expect(screen.getByText("Aucune notification pour l'instant.")).toBeTruthy();
    cleanup();
    fake.notifications = [alert('n1', 8, 'vote_opened', { kind: 'hegemon', city: 'delphis' })];
    await show('en');
    fireEvent.click(entry());
    expect(
      screen.getByText('Your league is electing its hegemon: vote on behalf of Delphis.'),
    ).toBeTruthy();
    expect(screen.getByRole('dialog', { name: 'Notifications' })).toBeTruthy();
    cleanup();
    fake.notifications = null;
    await show();
    fireEvent.click(entry());
    expect(within(screen.getByRole('dialog')).getByRole('alert').textContent).toBe(
      fr.app.loadFailed,
    );
  });
});
