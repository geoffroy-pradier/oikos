import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { vapidPublicKey } from './push-config';

// Point P-256 non compressé d'une clé neuve, comme l'écrit `pnpm --silent vapid:keys`.
const { publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const point = publicKey.export({ format: 'der', type: 'spki' }).subarray(-65);

describe('clé publique VAPID du client (#758)', () => {
  it('rend les 65 octets de la clé configurée', () => {
    expect(point[0]).toBe(4);
    expect(vapidPublicKey(point.toString('base64url'))).toEqual(new Uint8Array(point));
    expect(vapidPublicKey(` ${point.toString('base64url')}\n`)).toEqual(new Uint8Array(point));
  });

  it('aucune clé, ou une clé mal formée : pas d’abonnement possible', () => {
    const compressed = Buffer.concat([Buffer.from([2]), point.subarray(1, 33)]);
    for (const raw of [
      undefined,
      '',
      'clé',
      point.subarray(1).toString('base64url'),
      compressed.toString('base64url'),
      point.toString('base64'),
      `${point.toString('base64url')}AA`,
      65,
    ])
      expect(vapidPublicKey(raw), String(raw)).toBeNull();
  });

  it('lit `VITE_VAPID_PUBLIC_KEY` par défaut', () => {
    const configured = import.meta.env['VITE_VAPID_PUBLIC_KEY'] as string | undefined;
    expect(vapidPublicKey()).toEqual(configured ? vapidPublicKey(configured) : null);
  });
});
