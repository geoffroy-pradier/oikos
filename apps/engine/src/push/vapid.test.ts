import { createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';
import { base64urlBytes } from '@oikos/contracts';
import { describe, expect, it } from 'vitest';
import { generateVapidKeys, vapidEnvLines } from './vapid';

describe('clés VAPID locales (#758)', () => {
  it('une clé publique de 65 octets non compressée, une clé privée de 32 octets, en base64url canonique', () => {
    const { publicKey, privateKey } = generateVapidKeys();
    const point = base64urlBytes(publicKey);
    expect(point?.length).toBe(65);
    expect(point?.[0]).toBe(4);
    expect(base64urlBytes(privateKey)?.length).toBe(32);
  });

  it('les deux clés forment une paire : une signature de la privée se vérifie par la publique', () => {
    const { publicKey, privateKey } = generateVapidKeys();
    const point = Buffer.from(publicKey, 'base64url');
    const x = point.subarray(1, 33).toString('base64url');
    const y = point.subarray(33).toString('base64url');
    const jwk = { kty: 'EC', crv: 'P-256', x, y };
    const signer = createPrivateKey({ key: { ...jwk, d: privateKey }, format: 'jwk' });
    const verifier = createPublicKey({ key: jwk, format: 'jwk' });
    const message = Buffer.from('jeton VAPID');
    const signature = sign('sha256', message, { key: signer, dsaEncoding: 'ieee-p1363' });
    expect(verify('sha256', message, { key: verifier, dsaEncoding: 'ieee-p1363' }, signature)).toBe(
      true,
    );
    expect(
      verify(
        'sha256',
        Buffer.from('autre'),
        { key: verifier, dsaEncoding: 'ieee-p1363' },
        signature,
      ),
    ).toBe(false);
  });

  it('une paire neuve à chaque appel, écrite en deux lignes du `.env`', () => {
    const [first, second] = [generateVapidKeys(), generateVapidKeys()];
    expect(first.privateKey).not.toBe(second.privateKey);
    expect(vapidEnvLines(first)).toBe(
      `VITE_VAPID_PUBLIC_KEY=${first.publicKey}\nVAPID_PRIVATE_KEY=${first.privateKey}\n`,
    );
  });
});
