import { describe, expect, it } from 'vitest';
import { domainEventSchema } from './events';
import {
  base64urlBytes,
  canonicalPushEndpoint,
  effectivePreferences,
  NOTIFICATION_TYPES,
  notificationsSetPreferencesInputSchema,
  notificationsSubscribeInputSchema,
  notificationsUnsubscribeInputSchema,
} from './notifications';

const encode = (bytes: number[]) => Buffer.from(bytes).toString('base64url');
const p256dh = encode([4, ...Array.from({ length: 64 }, (_, index) => index)]);
const auth = encode(Array.from({ length: 16 }, (_, index) => 200 + index));
const subscription = {
  endpoint: 'https://fcm.googleapis.com/fcm/send/abc:DEF-123',
  keys: { p256dh, auth },
  device: 'Firefox · Linux',
};

describe('base64urlBytes (#758)', () => {
  it('décode la forme canonique, et elle seule', () => {
    for (const length of [0, 1, 2, 3, 16, 65]) {
      const bytes = Array.from({ length }, (_, index) => (index * 37 + 11) % 256);
      expect(base64urlBytes(encode(bytes))).toEqual(Uint8Array.from(bytes));
    }
    // Hors de l'alphabet, longueur impossible, bits de remplissage non nuls, remplissage.
    for (const bad of ['ab+c', 'ab/c', 'A', 'AAAAA', 'AB', 'AAB', 'AA==', 'é'])
      expect(base64urlBytes(bad), bad).toBeNull();
  });
});

describe('notifications.subscribe (#758)', () => {
  it('l’abonnement que donne le navigateur, clés gardées sans remplissage', () => {
    expect(notificationsSubscribeInputSchema.parse(subscription)).toEqual(subscription);
    const padded = { ...subscription, keys: { p256dh: `${p256dh}=`, auth: `${auth}==` } };
    expect(notificationsSubscribeInputSchema.parse(padded).keys).toEqual({ p256dh, auth });
    expect(
      notificationsSubscribeInputSchema.parse({ ...subscription, device: '  Safari · iOS ' })
        .device,
    ).toBe('Safari · iOS');
  });

  it('refuse un point d’envoi qui n’est pas une adresse https simple', () => {
    for (const endpoint of [
      'http://fcm.googleapis.com/fcm/send/x',
      'https://fcm.googleapis.com:443/fcm/send/x',
      'https://user@fcm.googleapis.com/x',
      'https://fcm.googleapis.com',
      'https://fcm.googleapis.com/a b',
      'https://fcm.googleapis.com/é',
      `https://fcm.googleapis.com/${'x'.repeat(2030)}`,
      'javascript:alert(1)',
    ])
      expect(
        notificationsSubscribeInputSchema.safeParse({ ...subscription, endpoint }).success,
        endpoint,
      ).toBe(false);
  });

  it('refuse des clés qui n’ont pas leur longueur ou leur forme exacte', () => {
    const keys = [
      { p256dh: encode([4, ...Array(63).fill(1)]), auth },
      { p256dh: encode([2, ...Array(64).fill(1)]), auth },
      { p256dh, auth: encode(Array(15).fill(1)) },
      { p256dh, auth: encode(Array(17).fill(1)) },
      { p256dh, auth: auth.replace(/.$/, 'B') },
      { p256dh: `${p256dh.slice(0, 10)}+${p256dh.slice(11)}`, auth },
      { p256dh, auth, extra: 'x' },
      { p256dh },
    ];
    for (const value of keys)
      expect(
        notificationsSubscribeInputSchema.safeParse({ ...subscription, keys: value }).success,
        JSON.stringify(value),
      ).toBe(false);
  });

  it('un appareil nommé en 64 caractères au plus, sans contrôle ; aucun autre champ, aucun compte', () => {
    // Contrôles C0 et C1, séparateurs de ligne et de paragraphe : les points de code que la base refuse aussi (#1295).
    const refused = ['\n', '\u0001', '\u001f', '\u007f', '\u0085', '\u009f', '\u2028', '\u2029'];
    for (const device of ['', '   ', 'x'.repeat(65), ...refused.map((char) => `Fire${char}fox`)])
      expect(notificationsSubscribeInputSchema.safeParse({ ...subscription, device }).success).toBe(
        false,
      );
    for (const device of ['x'.repeat(64), 'Fire\u00a0fox', 'Safari\u2027\u202aiOS'])
      expect(notificationsSubscribeInputSchema.safeParse({ ...subscription, device }).success).toBe(
        true,
      );
    for (const extra of [{ userId: crypto.randomUUID() }, { expirationTime: null }])
      expect(
        notificationsSubscribeInputSchema.safeParse({ ...subscription, ...extra }).success,
      ).toBe(false);
  });

  it('forme canonique du point d’envoi : une seule écriture par appareil, stable (#1295)', () => {
    const canonical = 'https://fcm.googleapis.com/fcm/send/abc:DEF-123';
    for (const variant of [
      canonical,
      'https://FCM.GoogleAPIs.com/fcm/send/abc:DEF-123',
      'https://fcm.googleapis.com/fcm/send/abc:DEF-123#fragment',
      'https://fcm.googleapis.com/fcm/x/../send/./abc:DEF-123',
      'https://fcm.googleapis.com/fcm/send/%2E%2E/send/abc:DEF-123',
    ])
      expect(canonicalPushEndpoint(variant), variant).toBe(canonical);
    // Le reste est opaque : échappements des adresses WNS gardés tels quels, en minuscules ; `%` isolé gardé.
    for (const opaque of [
      'https://wns2-par02p.notify.windows.com/w/?token=BQYAAAB%2bWz%3d%3d',
      'https://a.example/%61bc%2d%7e',
      'https://a.example/100%',
    ])
      expect(canonicalPushEndpoint(opaque), opaque).toBe(opaque);
    // Ce que le navigateur échappe lui-même l'est aussi ; au-delà de 2 048 caractères, ou illisible : aucune.
    expect(canonicalPushEndpoint('https://a.example/{x}')).toBe('https://a.example/%7Bx%7D');
    for (const bad of [`https://a.example/${'{'.repeat(700)}`, 'pas une adresse'])
      expect(canonicalPushEndpoint(bad), bad).toBeNull();
    // Stable : la forme canonique est sa propre forme canonique, et reste dans le schéma.
    const samples = [
      canonical,
      'https://A.example/a/%7e/../b?c=%41%2f#d',
      'https://a.example/%2e/x/%2E%2e/y',
      'https://a.example/a\\b?',
    ];
    for (const sample of samples) {
      const once = canonicalPushEndpoint(sample);
      expect(once, sample).not.toBeNull();
      expect(canonicalPushEndpoint(once ?? ''), sample).toBe(once);
      expect(notificationsUnsubscribeInputSchema.safeParse({ endpoint: once }).success).toBe(true);
    }
  });

  it('se désabonne par le seul point d’envoi', () => {
    expect(notificationsUnsubscribeInputSchema.parse({ endpoint: subscription.endpoint })).toEqual({
      endpoint: subscription.endpoint,
    });
    for (const bad of [
      {},
      { endpoint: 'http://x/y' },
      { endpoint: subscription.endpoint, userId: 'x' },
    ])
      expect(notificationsUnsubscribeInputSchema.safeParse(bad).success).toBe(false);
  });
});

describe('notifications.setPreferences (#758)', () => {
  it('six types, chacun actif ou coupé ; un type sans ligne est actif', () => {
    expect(NOTIFICATION_TYPES).toEqual([
      'order_executed',
      'ship_arrived',
      'vote_opened',
      'liturgy_assigned',
      'loan_due',
      'omen',
    ]);
    expect(
      effectivePreferences([
        { type: 'omen', enabled: false },
        { type: 'newsletter', enabled: false },
      ]),
    ).toEqual({
      order_executed: true,
      ship_arrived: true,
      vote_opened: true,
      liturgy_assigned: true,
      loan_due: true,
      omen: false,
    });
  });

  it('refuse un type inconnu, une valeur qui n’est pas un booléen et un réglage vide', () => {
    expect(
      notificationsSetPreferencesInputSchema.parse({
        preferences: { omen: false, loan_due: true },
      }),
    ).toEqual({ preferences: { omen: false, loan_due: true } });
    for (const preferences of [
      { newsletter: true },
      { omen: false, newsletter: true },
      { Omen: false },
      { omen: 'false' },
      { omen: null },
      {},
      { omen: undefined },
    ])
      expect(
        notificationsSetPreferencesInputSchema.safeParse({ preferences }).success,
        JSON.stringify(preferences),
      ).toBe(false);
    expect(notificationsSetPreferencesInputSchema.safeParse({ omen: false }).success).toBe(false);
  });

  it('les événements ne portent ni point d’envoi ni clé, et seulement les types changés', () => {
    const [userId, subscriptionId] = [crypto.randomUUID(), crypto.randomUUID()];
    for (const event of [
      { type: 'PushSubscribed', payload: { userId, subscriptionId } },
      { type: 'PushUnsubscribed', payload: { userId, subscriptionId, reason: 'evicted' } },
      { type: 'PushUnsubscribed', payload: { userId, subscriptionId, reason: 'expired' } },
      { type: 'NotificationPreferencesSet', payload: { userId, preferences: { omen: false } } },
    ])
      expect(domainEventSchema.parse(event)).toEqual(event);
    for (const event of [
      { type: 'PushSubscribed', payload: { userId, subscriptionId, endpoint: 'https://x/y' } },
      { type: 'PushUnsubscribed', payload: { userId, subscriptionId, reason: 'lost' } },
      { type: 'NotificationPreferencesSet', payload: { userId, preferences: {} } },
      { type: 'NotificationPreferencesSet', payload: { userId, preferences: { spam: true } } },
    ])
      expect(domainEventSchema.safeParse(event).success).toBe(false);
  });
});
