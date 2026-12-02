import { NOTIFICATION_TYPES } from '@oikos/contracts';
import i18next from 'i18next';
import { describe, expect, it } from 'vitest';
import en from './locales/en.json';
import fr from './locales/fr.json';
import {
  markNotificationsRead,
  notificationText,
  parseNotifications,
  readNotificationMark,
  unreadNotifications,
} from './notifications';

const row = (id: string, created: string, read: string | null = null, type = 'omen') => ({
  id,
  type,
  params: { days: 2 },
  created_at: created,
  read_at: read,
});

describe('liste des notifications (#760)', () => {
  it('de la plus récente à la plus ancienne ; une ligne que le client ne comprend pas est ignorée', () => {
    const list = parseNotifications([
      row('a', '2026-12-01T10:00:00Z'),
      row('c', '2026-12-01T12:00:00Z', '2026-12-01T12:05:00Z'),
      row('b', '2026-12-01T11:00:00Z', null, 'omen'),
      row('x', '2026-12-01T13:00:00Z', null, 'inconnu'),
      { id: 'y', type: 'omen', params: {}, created_at: 'hier', read_at: null },
      null,
    ]);
    expect(list.map((item) => item.id)).toEqual(['c', 'b', 'a']);
    expect(list[0]).toMatchObject({ readAt: Date.parse('2026-12-01T12:05:00Z'), type: 'omen' });
  });

  it('non lue : ni lue au compte ni vue sur l’appareil ; un minimum quand la lecture est pleine', () => {
    const list = parseNotifications([
      row('a', '2026-12-01T10:00:00Z'),
      row('b', '2026-12-01T11:00:00Z'),
      row('c', '2026-12-01T12:00:00Z', '2026-12-01T12:05:00Z'),
    ]);
    const seen = Date.parse('2026-12-01T10:30:00Z');
    expect(unreadNotifications(list, 0, 50)).toEqual({ count: 2, atLeast: false });
    expect(unreadNotifications(list, seen, 50)).toEqual({ count: 1, atLeast: false });
    expect(unreadNotifications(list, Date.parse('2026-12-02T00:00:00Z'), 50).count).toBe(0);
    expect(unreadNotifications(list, 0, 3)).toEqual({ count: 2, atLeast: true });
    expect(unreadNotifications(list, seen, 3)).toEqual({ count: 1, atLeast: false });
    expect(unreadNotifications([], 0, 0)).toEqual({ count: 0, atLeast: false });
  });
});

describe('marque de lecture des notifications (#760)', () => {
  const storage = () => {
    const kept = new Map<string, string>();
    return {
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => void kept.set(key, value),
      removeItem: (key: string) => void kept.delete(key),
      clear: () => kept.clear(),
      key: (index: number) => [...kept.keys()][index] ?? null,
      get length() {
        return kept.size;
      },
    };
  };
  const broken = () => {
    throw new Error('stockage refusé');
  };

  it('rien de lu au départ ; une marque ne recule jamais ; chaque maison a la sienne', () => {
    const store = storage();
    expect(readNotificationMark('h1', () => store)).toBe(0);
    markNotificationsRead('h1', 500, () => store);
    markNotificationsRead('h1', 300, () => store);
    expect(readNotificationMark('h1', () => store)).toBe(500);
    expect(readNotificationMark('h2', () => store)).toBe(0);
    store.setItem('oikos.notifications.read.h3', 'n’importe quoi');
    expect(readNotificationMark('h3', () => store)).toBe(0);
  });

  it('sans stockage, la mémoire de la page garde la marque', () => {
    markNotificationsRead('sans-stockage', 700, broken);
    expect(readNotificationMark('sans-stockage', broken)).toBe(700);
  });
});

describe('texte d’une notification (#760)', () => {
  async function texts(lng: 'fr' | 'en') {
    const instance = i18next.createInstance();
    await instance.init({
      resources: { fr: { translation: fr }, en: { translation: en } },
      lng,
      interpolation: { escapeValue: false },
    });
    return (type: (typeof NOTIFICATION_TYPES)[number], params: Record<string, unknown>) =>
      notificationText(instance.t, lng, { type, params });
  }
  const samples = {
    order_executed: { city: 'kalliste', good: 'wheat', side: 'sell', quantity: 1_200, price: 30 },
    ship_arrived: { city: 'elaia' },
    vote_opened: { kind: 'decree', city: 'ampelos' },
    liturgy_assigned: { city: 'halos', genre: 'trierarchy', due: 1_500 },
    loan_due: { outstanding: 501, days: 3 },
    omen: { days: 2 },
  } as const;

  it('chaque type se compose dans chaque langue, sans variable restée en gabarit', async () => {
    for (const lng of ['fr', 'en'] as const) {
      const compose = await texts(lng);
      for (const type of NOTIFICATION_TYPES) {
        const { title, body } = compose(type, samples[type]);
        expect(title, `${lng}:${type}`).not.toMatch(/notifications\./);
        expect(body, `${lng}:${type}`).not.toMatch(/\{\{|\}\}|undefined|NaN|notifications\./);
      }
    }
  });

  it("un genre de vote inconnu se dit d'une phrase de repli, pas par sa clé", async () => {
    for (const lng of ['fr', 'en'] as const) {
      const { body } = (await texts(lng))('vote_opened', { kind: 'referendum', city: 'ampelos' });
      expect(body, lng).not.toMatch(/notifications\.|vote_opened|referendum/);
      expect(body.length, lng).toBeGreaterThan(10);
    }
  });

  it('les noms de cité et de bien, les nombres de la langue et l’accord des jours', async () => {
    const french = await texts('fr');
    expect(french('order_executed', samples.order_executed)).toEqual({
      title: 'Ordre exécuté',
      body: `Blé : ${(1_200).toLocaleString('fr')} vendus à Kallistè, 30 oboles l'unité.`,
    });
    expect(french('loan_due', { outstanding: 10, days: 1 }).body).toContain('demain');
    expect(french('omen', { days: 4 }).body).toContain('dans 4 jours');
    const english = await texts('en');
    expect(english('liturgy_assigned', samples.liturgy_assigned).body).toBe(
      'Your house is assigned the trierarchy of Halos: 1,500 obols.',
    );
    expect(english('omen', { days: 1 }).body).toContain('tomorrow');
  });

  it('une cité, un bien ou un genre sans nom sont dits par leur identifiant', async () => {
    const compose = await texts('en');
    expect(
      compose('order_executed', {
        ...samples.order_executed,
        good: 'amber',
        city: 'atlantis',
        side: 'buy',
      }).body,
    ).toBe('amber: 1,200 bought in atlantis at 30 obols each.');
    expect(
      compose('liturgy_assigned', { ...samples.liturgy_assigned, genre: 'parade' }).body,
    ).toContain('parade');
  });
});
