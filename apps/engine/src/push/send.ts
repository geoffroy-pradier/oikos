import { isAllowedPushEndpoint, PUSH_SETTINGS } from '@oikos/config/push';
import { encryptPayload, vapidAuthorization, type PushTarget, type Vapid } from './webpush';

/**
 * Requête HTTP d'un envoi : `fetch` en production ; un service push factice local dans les tests. Le corps de la réponse,
 * jamais lu, est annulé : la connexion se libère.
 */
export type PushFetch = (
  url: string,
  init: {
    method: 'POST';
    headers: Record<string, string>;
    body: Uint8Array;
    redirect: 'manual';
    signal: AbortSignal;
  },
) => Promise<{ status: number; body?: { cancel(): Promise<void> } | null }>;

/**
 * Issue d'un envoi : reçu par le service (`sent`), abonnement expiré à retirer (404, 410), à retenter (délai, 408, 429,
 * 5xx, réseau), refusé par le service (toute autre réponse, redirection comprise), ou jamais envoyé parce que le point
 * d'envoi n'est pas d'un service push admis (`refused`).
 */
export type PushOutcome = 'sent' | 'expired' | 'retry' | 'rejected' | 'refused';

export function pushOutcome(status: number): Exclude<PushOutcome, 'refused'> {
  if (status >= 200 && status < 300) return 'sent';
  if (status === 404 || status === 410) return 'expired';
  if (status === 408 || status === 429 || status >= 500) return 'retry';
  return 'rejected';
}

/**
 * Envoie une charge JSON à un appareil. Relit d'abord la liste des services push admis : un point d'envoi hors liste
 * n'est jamais joint. Une redirection n'est pas suivie.
 */
export async function sendPush(
  target: PushTarget,
  payload: object,
  options: { vapid: Vapid; ttlSeconds: number; now: Date; fetch?: PushFetch },
): Promise<PushOutcome> {
  if (!isAllowedPushEndpoint(target.endpoint)) return 'refused';
  const plaintext = Buffer.from(JSON.stringify(payload));
  if (plaintext.length > PUSH_SETTINGS.maxPayloadBytes) throw new Error('Push payload too large');
  const post: PushFetch = options.fetch ?? fetch;
  try {
    const response = await post(target.endpoint, {
      method: 'POST',
      headers: {
        Authorization: vapidAuthorization(target.endpoint, options.vapid, options.now),
        'Content-Encoding': 'aes128gcm',
        'Content-Type': 'application/octet-stream',
        TTL: String(options.ttlSeconds),
        Urgency: 'normal',
      },
      body: encryptPayload(plaintext, target),
      redirect: 'manual',
      signal: AbortSignal.timeout(PUSH_SETTINGS.requestTimeoutMs),
    });
    await response.body?.cancel().catch(() => undefined);
    return pushOutcome(response.status);
  } catch {
    return 'retry';
  }
}
