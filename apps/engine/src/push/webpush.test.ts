import { PUSH_SETTINGS } from '@oikos/config/push';
import { describe, expect, it } from 'vitest';
import { decryptPayload, newDevice, verifyVapid } from './fake-push.fixtures';
import { generateVapidKeys } from './vapid';
import { encryptPayload, vapidAuthorization, vapidFromPrivateKey } from './webpush';

const b64 = (text: string) => Buffer.from(text, 'base64url');

describe('chiffrement des envois push (RFC 8291, #759)', () => {
  it('suit le vecteur de l’annexe A de la RFC 8291', () => {
    const body = encryptPayload(
      Buffer.from('When I grow up, I want to be a watermelon'),
      {
        p256dh:
          'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
        auth: 'BTBZMqHH6r4Tts7J_aSIgg',
      },
      {
        salt: b64('DGv6ra1nlYgDCS1FRnbzlw'),
        serverPrivateKey: b64('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw'),
      },
    );
    expect(body.toString('base64url')).toBe(
      'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
    );
  });

  it('l’appareil seul déchiffre ; une clé et un sel neufs à chaque envoi ; un corps altéré est refusé', () => {
    const device = newDevice();
    const plaintext = Buffer.from(JSON.stringify({ title: 'OIKOS', body: 'Ἀγορά — 12 oboles' }));
    const first = encryptPayload(plaintext, device);
    const second = encryptPayload(plaintext, device);
    expect(decryptPayload(first, device)).toEqual(plaintext);
    expect(first.subarray(0, 16)).not.toEqual(second.subarray(0, 16));
    expect(first.subarray(21, 86)).not.toEqual(second.subarray(21, 86));
    expect(() => decryptPayload(first, newDevice())).toThrow();
    const altered = Buffer.from(first);
    altered[100] = (altered[100] ?? 0) ^ 1;
    expect(() => decryptPayload(altered, device)).toThrow();
  });
});

describe('jeton VAPID (RFC 8292, #759)', () => {
  it('la clé publique se déduit de la privée, et le jeton se vérifie par elle, pour l’origine du service', () => {
    const keys = generateVapidKeys();
    const vapid = vapidFromPrivateKey(keys.privateKey, 'mailto:exploitation@example.test');
    expect(vapid.publicKey).toBe(keys.publicKey);
    const now = new Date('2026-12-02T12:00:00Z');
    const header = vapidAuthorization('https://fcm.googleapis.com/fcm/send/abc', vapid, now);
    const claims = verifyVapid(header, 'https://fcm.googleapis.com');
    expect(claims).toEqual({
      aud: 'https://fcm.googleapis.com',
      exp: now.getTime() / 1000 + PUSH_SETTINGS.vapidTokenSeconds,
      sub: 'mailto:exploitation@example.test',
      k: keys.publicKey,
    });
    expect(PUSH_SETTINGS.vapidTokenSeconds).toBeLessThan(86_400);
    expect(verifyVapid(header, 'https://updates.push.services.mozilla.com')).toBeNull();
    const other = vapidFromPrivateKey(generateVapidKeys().privateKey, 'mailto:x@example.test');
    expect(
      verifyVapid(header.replace(/k=.*$/, `k=${other.publicKey}`), 'https://fcm.googleapis.com'),
    ).toBeNull();
  });
});
