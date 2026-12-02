import type { NotificationsSubscribeInput } from '@oikos/contracts';
import { vapidPublicKey } from './push-config';

/** Ce que le navigateur offre aux notifications : tout, rien, ou tout sans la clé VAPID du serveur (#758). */
export type PushSupport = 'supported' | 'unsupported' | 'unconfigured';

export function pushSupport(
  scope: { navigator: object } = window,
  key: Uint8Array | null = vapidPublicKey(),
): PushSupport {
  if (
    !('serviceWorker' in scope.navigator) ||
    !('PushManager' in scope) ||
    !('Notification' in scope)
  )
    return 'unsupported';
  return key ? 'supported' : 'unconfigured';
}

const BROWSERS: [RegExp, string][] = [
  [/Edg(?:e|A|iOS)?\//, 'Edge'],
  [/Firefox\/|FxiOS\//, 'Firefox'],
  [/Chrome\/|CriOS\//, 'Chrome'],
  [/Safari\//, 'Safari'],
];
const SYSTEMS: [RegExp, string][] = [
  [/Android/, 'Android'],
  [/iPhone|iPad|iPod/, 'iOS'],
  [/Windows/, 'Windows'],
  [/Mac OS X|Macintosh/, 'macOS'],
  [/Linux|X11/, 'Linux'],
];

/** Nom court de l'appareil : navigateur et système, rien de plus (jamais l'agent complet). */
export function deviceName(userAgent: string): string {
  const browser = BROWSERS.find(([pattern]) => pattern.test(userAgent))?.[1];
  const system = SYSTEMS.find(([pattern]) => pattern.test(userAgent))?.[1];
  return [browser, system].filter(Boolean).join(' · ') || 'Web';
}

/** La commande `notifications.subscribe` d'un abonnement du navigateur ; `null` s'il ne porte pas ses clés. */
export function subscribeInput(
  subscription: PushSubscription,
  device: string,
): NotificationsSubscribeInput | null {
  const { endpoint, keys } = subscription.toJSON();
  if (!endpoint || !keys?.['p256dh'] || !keys['auth']) return null;
  return { endpoint, keys: { p256dh: keys['p256dh'], auth: keys['auth'] }, device };
}

/** Le service worker du client ; `null` tant qu'il n'est pas enregistré (développement, première visite refusée). */
export async function worker(): Promise<ServiceWorkerRegistration | null> {
  return (await navigator.serviceWorker.getRegistration()) ?? null;
}

/** L'abonnement de cet appareil au service push du navigateur, s'il y en a un. */
export async function localSubscription(): Promise<PushSubscription | null> {
  return (await (await worker())?.pushManager.getSubscription()) ?? null;
}

/** Abonne cet appareil au service push : à lancer sur un geste du joueur, une fois la permission accordée. */
export async function subscribeHere(
  key: Uint8Array<ArrayBuffer>,
): Promise<PushSubscription | null> {
  const registration = await worker();
  return registration
    ? registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key })
    : null;
}
