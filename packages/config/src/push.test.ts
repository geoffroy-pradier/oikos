import { describe, expect, it } from 'vitest';
import { isAllowedPushEndpoint, PUSH_SETTINGS } from './push';

describe('services push admis (#758)', () => {
  it('admet les points d’envoi des navigateurs courants', () => {
    for (const endpoint of [
      'https://fcm.googleapis.com/fcm/send/abc:def',
      'https://updates.push.services.mozilla.com/wpush/v2/gAAAA',
      'https://web.push.apple.com/QGx2',
      'https://wns2-par02p.notify.windows.com/w/?token=BQYAAA',
      'https://FCM.googleapis.com/fcm/send/x',
    ])
      expect(isAllowedPushEndpoint(endpoint), endpoint).toBe(true);
  });

  it('refuse tout autre serveur, même proche d’un service admis', () => {
    for (const endpoint of [
      'http://fcm.googleapis.com/fcm/send/x',
      'https://fcm.googleapis.com:8443/fcm/send/x',
      'https://user:pw@fcm.googleapis.com/fcm/send/x',
      'https://fcm.googleapis.com.evil.example/x',
      'https://evil-fcm.googleapis.com/x',
      'https://notify.windows.com/x',
      'https://evilnotify.windows.com/x',
      'https://127.0.0.1/x',
      'https://[::1]/x',
      'https://localhost/x',
      'https://169.254.169.254/latest/meta-data',
      'pas une adresse',
      '',
    ])
      expect(isAllowedPushEndpoint(endpoint), endpoint).toBe(false);
  });

  it('suit la liste donnée, et une limite d’appareils entière et positive', () => {
    expect(isAllowedPushEndpoint('https://push.example.test/x', ['push.example.test'])).toBe(true);
    expect(isAllowedPushEndpoint('https://fcm.googleapis.com/x', ['push.example.test'])).toBe(
      false,
    );
    expect(Number.isInteger(PUSH_SETTINGS.maxSubscriptionsPerAccount)).toBe(true);
    expect(PUSH_SETTINGS.maxSubscriptionsPerAccount).toBeGreaterThan(0);
    expect(Object.isFrozen(PUSH_SETTINGS.serviceHosts)).toBe(true);
  });

  it('un envoi (#759) : délai borné, jeton de moins de 24 heures, charge chiffrée sous 4 096 octets', () => {
    expect(PUSH_SETTINGS.requestTimeoutMs).toBeGreaterThan(0);
    expect(PUSH_SETTINGS.requestTimeoutMs).toBeLessThan(30_000);
    expect(Number.isInteger(PUSH_SETTINGS.concurrency) && PUSH_SETTINGS.concurrency > 0).toBe(true);
    expect(PUSH_SETTINGS.vapidTokenSeconds).toBeLessThanOrEqual(86_400);
    // En-tête aes128gcm (86 octets), délimiteur (1) et étiquette (16) autour de la charge.
    expect(PUSH_SETTINGS.maxPayloadBytes + 86 + 1 + 16).toBeLessThanOrEqual(4_096);
  });
});
