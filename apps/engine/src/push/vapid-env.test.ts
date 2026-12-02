import { describe, expect, it } from 'vitest';
import { generateVapidKeys } from './vapid';
import { vapidFromEnv } from './vapid-env';

const keys = generateVapidKeys();
const env = (VAPID_PRIVATE_KEY?: string, VAPID_SUBJECT?: string) => ({
  VAPID_PRIVATE_KEY,
  VAPID_SUBJECT,
});

describe('clés VAPID de l’environnement du moteur (#759)', () => {
  it('une clé de la courbe et un contact mailto: ou https: : le moteur pousse', () => {
    for (const subject of [
      'mailto:exploitation@example.test',
      'https://oikos.example.test/contact',
    ])
      expect(vapidFromEnv(env(keys.privateKey, subject))).toEqual({
        vapid: { publicKey: keys.publicKey, privateKey: keys.privateKey, subject },
        reason: null,
      });
  });

  it('absente ou invalide : rien n’est poussé, et la raison ne cite jamais la clé', () => {
    const outOfCurve = Buffer.alloc(32, 0xff).toString('base64url');
    const zero = Buffer.alloc(32).toString('base64url');
    const cases: [ReturnType<typeof env>, string][] = [
      [env(), 'missing'],
      [env(keys.privateKey), 'missing'],
      [env(undefined, 'mailto:x@example.test'), 'missing'],
      [env('  ', 'mailto:x@example.test'), 'missing'],
      [env(keys.publicKey, 'mailto:x@example.test'), '32 bytes'],
      [env(`${keys.privateKey}=`, 'mailto:x@example.test'), '32 bytes'],
      [env('pas une clé', 'mailto:x@example.test'), '32 bytes'],
      [env(outOfCurve, 'mailto:x@example.test'), 'P-256'],
      [env(zero, 'mailto:x@example.test'), 'P-256'],
      [env(keys.privateKey, 'exploitation@example.test'), 'mailto'],
      [env(keys.privateKey, 'http://oikos.example.test'), 'mailto'],
      [env(keys.privateKey, 'mailto:'), 'mailto'],
      [env(keys.privateKey, 'https://user@oikos.example.test'), 'mailto'],
    ];
    for (const [given, reason] of cases) {
      const result = vapidFromEnv(given);
      expect(result.vapid).toBeNull();
      expect(result.reason).toContain(reason);
      expect(result.reason).not.toContain(keys.privateKey);
    }
  });
});
