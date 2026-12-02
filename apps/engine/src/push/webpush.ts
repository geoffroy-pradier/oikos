import {
  createCipheriv,
  createECDH,
  createHmac,
  createPrivateKey,
  randomBytes,
  sign,
  type ECDH,
} from 'node:crypto';
import { PUSH_SETTINGS } from '@oikos/config/push';

/**
 * Envoi push web (#759) : charge chiffrée pour l'appareil (RFC 8291, `aes128gcm` de RFC 8188) et signée par la clé
 * VAPID du serveur (RFC 8292), sans service tiers. Le point d'envoi et les clés de l'appareil ne sortent jamais d'ici :
 * ni dans un journal, ni dans une erreur.
 */
export interface PushTarget {
  endpoint: string;
  p256dh: string;
  auth: string;
}

/** Clés VAPID du serveur, en base64url : publique (point P-256 non compressé) et privée ; contact de l'exploitant. */
export interface Vapid {
  publicKey: string;
  privateKey: string;
  subject: string;
}

/** Clés VAPID d'après la seule clé privée (`VAPID_PRIVATE_KEY`) : la publique s'en déduit, elle ne peut différer. */
export function vapidFromPrivateKey(privateKey: string, subject: string): Vapid {
  const ecdh = createECDH('prime256v1');
  ecdh.setPrivateKey(Buffer.from(privateKey, 'base64url'));
  return { publicKey: ecdh.getPublicKey().toString('base64url'), privateKey, subject };
}

const hmac = (key: Buffer, ...data: Buffer[]) =>
  createHmac('sha256', key).update(Buffer.concat(data)).digest();
const info = (text: string) => Buffer.from(`${text}\0`, 'latin1');
const ONE = Buffer.from([1]);
const RECORD_SIZE = 4096;

/**
 * Chiffre une charge pour un appareil (RFC 8291, section 3.4) : une clé éphémère du serveur et un sel neufs à chaque
 * envoi, sauf pour les vecteurs de test qui les fixent. Rend le corps de la requête, en-tête `aes128gcm` compris.
 */
export function encryptPayload(
  plaintext: Buffer,
  target: Pick<PushTarget, 'p256dh' | 'auth'>,
  fixed: { salt?: Buffer; serverPrivateKey?: Buffer } = {},
): Buffer {
  const ecdh: ECDH = createECDH('prime256v1');
  if (fixed.serverPrivateKey) ecdh.setPrivateKey(fixed.serverPrivateKey);
  else ecdh.generateKeys();
  const salt = fixed.salt ?? randomBytes(16);
  const userAgentKey = Buffer.from(target.p256dh, 'base64url');
  const serverKey = ecdh.getPublicKey();
  const prkKey = hmac(Buffer.from(target.auth, 'base64url'), ecdh.computeSecret(userAgentKey));
  const ikm = hmac(prkKey, info('WebPush: info'), userAgentKey, serverKey, ONE);
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, info('Content-Encoding: aes128gcm'), ONE).subarray(0, 16);
  const nonce = hmac(prk, info('Content-Encoding: nonce'), ONE).subarray(0, 12);
  const cipher = createCipheriv('aes-128-gcm', cek, nonce);
  // Un seul enregistrement, le dernier : délimiteur 0x02, sans remplissage.
  const sealed = Buffer.concat([
    cipher.update(plaintext),
    cipher.update(Buffer.from([2])),
    cipher.final(),
  ]);
  const header = Buffer.alloc(21);
  salt.copy(header, 0);
  header.writeUInt32BE(RECORD_SIZE, 16);
  header.writeUInt8(serverKey.length, 20);
  return Buffer.concat([header, serverKey, sealed, cipher.getAuthTag()]);
}

/** En-tête `Authorization` d'un envoi (RFC 8292) : jeton ES256 pour l'origine du service push, et clé publique. */
export function vapidAuthorization(endpoint: string, vapid: Vapid, now: Date): string {
  const point = Buffer.from(vapid.publicKey, 'base64url');
  const key = createPrivateKey({
    key: {
      kty: 'EC',
      crv: 'P-256',
      x: point.subarray(1, 33).toString('base64url'),
      y: point.subarray(33).toString('base64url'),
      d: vapid.privateKey,
    },
    format: 'jwk',
  });
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const exp = Math.floor(now.getTime() / 1000) + PUSH_SETTINGS.vapidTokenSeconds;
  const unsigned = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: new URL(endpoint).origin, exp, sub: vapid.subject })}`;
  const signature = sign('sha256', Buffer.from(unsigned), { key, dsaEncoding: 'ieee-p1363' });
  return `vapid t=${unsigned}.${signature.toString('base64url')}, k=${vapid.publicKey}`;
}
