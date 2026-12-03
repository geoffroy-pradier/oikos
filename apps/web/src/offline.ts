import { useSyncExternalStore } from 'react';

/** Appareil hors ligne (`docs/specs/10-ux-ui.md`) : l'écriture est coupée, et l'écran le dit (`OfflineNotice`). */
const subscribe = (notify: () => void) => {
  window.addEventListener('online', notify);
  window.addEventListener('offline', notify);
  return () => {
    window.removeEventListener('online', notify);
    window.removeEventListener('offline', notify);
  };
};

/** Vrai quand l'appareil est connecté à un réseau ; faux : lecture sur les dernières données, écriture coupée. */
export const isOnline = () => typeof navigator === 'undefined' || navigator.onLine !== false;
export const useOnline = () => useSyncExternalStore(subscribe, isOnline, () => true);
