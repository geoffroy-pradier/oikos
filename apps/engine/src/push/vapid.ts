import { generateKeyPairSync } from 'node:crypto';

/**
 * Paire de clés VAPID (RFC 8292) du serveur de notifications push (#758) : la clé publique, point P-256 non compressé
 * de 65 octets en base64url, va au client (`VITE_VAPID_PUBLIC_KEY`), qui la donne au navigateur à l'abonnement ; la
 * clé privée, scalaire de 32 octets en base64url, reste au moteur (`VAPID_PRIVATE_KEY`), qui signe ses envois (#759).
 * Générée ici pour le poste local et les tests ; la paire de production est un secret saisi par un humain (#769).
 */
export interface VapidKeys {
  publicKey: string;
  privateKey: string;
}

export function generateVapidKeys(): VapidKeys {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const { x, y, d } = privateKey.export({ format: 'jwk' });
  if (!x || !y || !d) throw new Error('The P-256 key pair has no coordinates');
  const point = Buffer.concat([
    Buffer.from([4]),
    Buffer.from(x, 'base64url'),
    Buffer.from(y, 'base64url'),
  ]);
  return { publicKey: point.toString('base64url'), privateKey: d };
}

/** Lignes à ajouter au `.env` de la racine, lu par le client (Vite) et par le moteur. */
export const vapidEnvLines = ({ publicKey, privateKey }: VapidKeys) =>
  `VITE_VAPID_PUBLIC_KEY=${publicKey}\nVAPID_PRIVATE_KEY=${privateKey}\n`;
