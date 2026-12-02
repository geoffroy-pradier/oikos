import {
  createDecipheriv,
  createECDH,
  createHmac,
  createPublicKey,
  randomBytes,
  verify,
} from 'node:crypto';

/**
 * Rôle du navigateur dans les tests (#759) seulement : un appareil abonné, qui déchiffre la charge d'un envoi avec ses
 * clés, et la vérification du jeton VAPID que fait le service push. Aucun vrai service push n'est joint.
 */

/** Un appareil abonné : ses clés publiques, telles que le navigateur les donne, et sa clé privée. */
export interface Device {
  p256dh: string;
  auth: string;
  privateKey: Buffer;
}

export function newDevice(): Device {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  return {
    p256dh: ecdh.getPublicKey().toString('base64url'),
    auth: randomBytes(16).toString('base64url'),
    privateKey: ecdh.getPrivateKey(),
  };
}

const hmac = (key: Buffer, ...data: Buffer[]) =>
  createHmac('sha256', key).update(Buffer.concat(data)).digest();
const info = (text: string) => Buffer.from(`${text}\0`, 'latin1');

/** Côté navigateur (RFC 8291) : déchiffre le corps d'un envoi ; lève une erreur s'il a été altéré. */
export function decryptPayload(body: Buffer, device: Device): Buffer {
  const salt = body.subarray(0, 16);
  const idLength = body.readUInt8(20);
  const serverKey = body.subarray(21, 21 + idLength);
  const sealed = body.subarray(21 + idLength, body.length - 16);
  const ecdh = createECDH('prime256v1');
  ecdh.setPrivateKey(device.privateKey);
  const userAgentKey = ecdh.getPublicKey();
  const prkKey = hmac(Buffer.from(device.auth, 'base64url'), ecdh.computeSecret(serverKey));
  const one = Buffer.from([1]);
  const ikm = hmac(prkKey, info('WebPush: info'), userAgentKey, serverKey, one);
  const prk = hmac(salt, ikm);
  const decipher = createDecipheriv(
    'aes-128-gcm',
    hmac(prk, info('Content-Encoding: aes128gcm'), one).subarray(0, 16),
    hmac(prk, info('Content-Encoding: nonce'), one).subarray(0, 12),
  );
  decipher.setAuthTag(body.subarray(body.length - 16));
  const record = Buffer.concat([decipher.update(sealed), decipher.final()]);
  if (record.at(-1) !== 2) throw new Error('Not a last record');
  return record.subarray(0, -1);
}

/** Vérifie un en-tête `Authorization` VAPID : signature par la clé annoncée, audience. Rend ses revendications. */
export function verifyVapid(authorization: string, origin: string) {
  const match = /^vapid t=([\w-]+)\.([\w-]+)\.([\w-]+), k=([\w-]+)$/.exec(authorization);
  if (!match) return null;
  const [, header, claims, signature, k] = match as unknown as [
    string,
    string,
    string,
    string,
    string,
  ];
  const point = Buffer.from(k, 'base64url');
  const key = createPublicKey({
    key: {
      kty: 'EC',
      crv: 'P-256',
      x: point.subarray(1, 33).toString('base64url'),
      y: point.subarray(33).toString('base64url'),
    },
    format: 'jwk',
  });
  const signed = verify(
    'sha256',
    Buffer.from(`${header}.${claims}`),
    { key, dsaEncoding: 'ieee-p1363' },
    Buffer.from(signature, 'base64url'),
  );
  const payload = JSON.parse(Buffer.from(claims, 'base64url').toString()) as {
    aud: string;
    exp: number;
    sub: string;
  };
  return signed && payload.aud === origin ? { ...payload, k } : null;
}
