import { describe, expect, it } from 'vitest';
import {
  markNotificationsRead,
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
