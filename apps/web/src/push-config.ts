import { base64urlBytes } from '@oikos/contracts';

/**
 * Clé publique VAPID du serveur de notifications (#758), lue dans la configuration du client
 * (`VITE_VAPID_PUBLIC_KEY`, voir `.env.example`) : le navigateur la reçoit à l'abonnement
 * (`applicationServerKey`) et n'accepte ensuite que les envois signés par sa clé privée, que seul le moteur garde.
 * `null` si elle manque ou n'est pas un point P-256 non compressé de 65 octets en base64url : le client ne propose
 * alors aucun abonnement, et l'écran le dit (#760). Seule la forme est vérifiée ici : le navigateur refuse à
 * l'abonnement un point hors de la courbe.
 */
export function vapidPublicKey(
  raw: unknown = import.meta.env['VITE_VAPID_PUBLIC_KEY'],
): Uint8Array<ArrayBuffer> | null {
  if (typeof raw !== 'string') return null;
  const bytes = base64urlBytes(raw.trim());
  return bytes?.length === 65 && bytes[0] === 4 ? new Uint8Array(bytes) : null;
}
