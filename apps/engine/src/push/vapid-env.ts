import { base64urlBytes } from '@oikos/contracts';
import { vapidFromPrivateKey, type Vapid } from './webpush';

/** Contact de l'exploitant (RFC 8292) : une adresse `mailto:` ou `https:`. */
const SUBJECT = /^(mailto:[^\s@/]+@[^\s@/]+|https:\/\/[^\s/?#@]+(\/\S*)?)$/;

/**
 * Clés VAPID du moteur (#759), lues dans son environnement : une clé privée P-256 de 32 octets en base64url
 * (`VAPID_PRIVATE_KEY`) et le contact de l'exploitant (`VAPID_SUBJECT`). Absentes ou invalides, le moteur liste les
 * notifications sans rien pousser, et ne s'arrête pas : la raison, rendue, ne cite jamais la clé.
 */
export function vapidFromEnv(
  env: Record<string, string | undefined>,
): { vapid: Vapid; reason: null } | { vapid: null; reason: string } {
  const key = env['VAPID_PRIVATE_KEY']?.trim();
  const subject = env['VAPID_SUBJECT']?.trim();
  if (!key || !subject)
    return { vapid: null, reason: 'VAPID_PRIVATE_KEY or VAPID_SUBJECT missing' };
  if (base64urlBytes(key)?.length !== 32)
    return { vapid: null, reason: 'VAPID_PRIVATE_KEY is not 32 bytes in base64url' };
  if (!SUBJECT.test(subject))
    return { vapid: null, reason: 'VAPID_SUBJECT is neither a mailto: nor an https: address' };
  try {
    return { vapid: vapidFromPrivateKey(key, subject), reason: null };
  } catch {
    return { vapid: null, reason: 'VAPID_PRIVATE_KEY is not a P-256 private key' };
  }
}
