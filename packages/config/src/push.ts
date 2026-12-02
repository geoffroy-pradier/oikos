/**
 * Réglages des notifications push (#758) qui ne relèvent pas de l'équilibrage : ils ne sont pas versionnés en base,
 * mais restent hors du code des applications (règle 1 du `CLAUDE.md`). Lus par l'API à l'abonnement, et par le moteur
 * avant chaque envoi (#759).
 */
export const PUSH_SETTINGS = Object.freeze({
  /**
   * Appareils abonnés au plus par compte : un appareil de plus retire le plus ancien. Borne la table et les envois
   * d'un compte, même si ses anciens navigateurs ne se sont jamais désabonnés.
   */
  maxSubscriptionsPerAccount: 10,
  /**
   * Services push des navigateurs, seuls hôtes acceptés pour un point d'envoi : le moteur y envoie des requêtes, et
   * une adresse choisie par un joueur ne doit pas lui faire joindre un autre serveur. `*.` admet tout sous-domaine.
   * Chrome (FCM), Firefox (Mozilla), Safari (Apple), Edge (WNS).
   */
  serviceHosts: Object.freeze([
    'fcm.googleapis.com',
    'updates.push.services.mozilla.com',
    'web.push.apple.com',
    '*.notify.windows.com',
  ]),
  /**
   * Attente au plus de la réponse d'un service push, en millisecondes ; au-delà, l'envoi est retenté (#759). Sous les
   * 30 secondes de `notifications.retrySeconds` au moins : un envoi réservé part avant l'échéance de sa réservation.
   */
  requestTimeoutMs: 10_000,
  /** Envois en cours au plus, en parallèle, par passage du moteur (#759). */
  concurrency: 10,
  /** Validité du jeton VAPID d'un envoi, en secondes : moins de 24 heures (RFC 8292). */
  vapidTokenSeconds: 43_200,
  /** Charge d'un envoi au plus, en octets avant chiffrement : sous les 4 096 octets qu'admettent les services push. */
  maxPayloadBytes: 3_000,
});

/** Vrai si le point d'envoi est une adresse `https`, sans port ni compte, d'un service push admis. */
export function isAllowedPushEndpoint(
  endpoint: string,
  hosts: readonly string[] = PUSH_SETTINGS.serviceHosts,
): boolean {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' || url.port !== '' || url.username !== '' || url.password !== '')
    return false;
  const host = url.hostname;
  return hosts.some((pattern) =>
    pattern.startsWith('*.')
      ? host.endsWith(pattern.slice(1)) && host.length > pattern.length - 1
      : host === pattern,
  );
}
