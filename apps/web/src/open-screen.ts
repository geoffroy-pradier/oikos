/**
 * Message que le service worker envoie à la page restée ouverte quand un clic de notification vise un écran.
 * Même valeur que `OPEN_MESSAGE` de `public/push-sw.js` : à changer des deux côtés.
 */
export const OPEN_SCREEN_MESSAGE = 'oikos:open-screen';

/** Ouvre l'écran que vise un clic de notification, sans recharger la page ; rend de quoi cesser d'écouter. */
export function listenForOpenScreen(navigate: (path: string) => void): () => void {
  if (!('serviceWorker' in navigator)) return () => undefined;
  const container = navigator.serviceWorker;
  const onMessage = (event: MessageEvent<unknown>) => {
    const data = event.data as { type?: unknown; path?: unknown } | null;
    if (
      data?.type === OPEN_SCREEN_MESSAGE &&
      typeof data.path === 'string' &&
      data.path.startsWith('/') &&
      !data.path.startsWith('//')
    )
      navigate(data.path);
  };
  container.addEventListener('message', onMessage);
  return () => container.removeEventListener('message', onMessage);
}
