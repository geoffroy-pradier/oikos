// Notifications push du service worker (#760). Importé par le service worker que Workbox génère (`importScripts`,
// vite.config.ts), pour que la nouvelle version du client reste proposée par le bandeau de mise à jour.
// Le texte arrive composé par le moteur dans la langue du compte (`{ type, title, body }`, jamais un nom de joueur) ;
// ce fichier n'affiche que lui. L'écran ouvert au clic dépend du type (`PATHS`, repris par `notifications.ts`).

/* global self, URL */

const PATHS = {
  order_executed: '/agora',
  ship_arrived: '/carte',
  vote_opened: '/cite',
  liturgy_assigned: '/cite/liturgie',
  loan_due: '/finances',
  omen: '/',
  // Envoi regroupé : plusieurs notifications, la liste est dans l'onglet Messages.
  grouped: '/messages',
};
/**
 * Message du service worker à la page qui reste ouverte : elle ouvre elle-même l'écran, sans recharger.
 * Même valeur que `OPEN_SCREEN_MESSAGE` d'`apps/web/src/open-screen.ts` : à changer des deux côtés.
 */
const OPEN_MESSAGE = 'oikos:open-screen';

function readPayload(event) {
  try {
    const data = event.data ? event.data.json() : null;
    return data && typeof data === 'object' ? data : {};
  } catch {
    return {};
  }
}

self.addEventListener('push', (event) => {
  const { type, title, body } = readPayload(event);
  const path = Object.hasOwn(PATHS, type) ? PATHS[type] : '/';
  event.waitUntil(
    self.registration.showNotification(typeof title === 'string' && title ? title : 'OIKOS', {
      body: typeof body === 'string' ? body : '',
      icon: '/icon-192.png',
      // Un type par étiquette : une notification de même type remplace la précédente au lieu de s'empiler.
      tag: Object.hasOwn(PATHS, type) ? type : 'oikos',
      data: { path },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data;
  // Un chemin du jeu commence par un seul « / » : `//hote` est une adresse d'un autre site.
  const path =
    data &&
    typeof data.path === 'string' &&
    data.path.startsWith('/') &&
    !data.path.startsWith('//')
      ? data.path
      : '/';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (windows) => {
      const open = windows.find((client) => new URL(client.url).origin === self.location.origin);
      if (!open) return self.clients.openWindow(path);
      // Un navigateur peut refuser de donner le foyer ; la page n'en reçoit pas moins l'écran à montrer.
      await open.focus().catch(() => undefined);
      open.postMessage({ type: OPEN_MESSAGE, path });
      return undefined;
    }),
  );
});
