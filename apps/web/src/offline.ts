import { useSyncExternalStore } from 'react';
import { CLIENT_SETTINGS } from '@oikos/config/client';

/**
 * Dernières lectures consultables hors ligne (`docs/specs/10-ux-ui.md`) : chaque lecture réussie d'une vue est
 * gardée sur l'appareil, sous la clé de la lecture, et rendue quand l'appareil est hors ligne et que la lecture
 * échoue. Les lectures sont celles du compte connecté : elles sont effacées à la déconnexion et quand un autre
 * compte se connecte. Le stockage peut être absent ou plein : le jeu marche alors comme avant, sans repli.
 */
const PREFIX = 'oikos.read.';
const OWNER = 'oikos.read-owner';

interface Entry {
  at: number;
  rows: unknown[];
}

const storage = () => {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
};

const keysOf = (store: Storage) =>
  Array.from({ length: store.length }, (_, index) => store.key(index)).filter(
    (key): key is string => key !== null && key.startsWith(PREFIX),
  );

/** Garde les lignes qu'une lecture vient de rendre ; au-delà de `offlineReadMaxRows`, la lecture n'est pas gardée. */
export function rememberRows(key: string, rows: unknown[]) {
  const store = storage();
  if (!store) return;
  try {
    if (rows.length > CLIENT_SETTINGS.offlineReadMaxRows) {
      store.removeItem(PREFIX + key);
      return;
    }
    store.setItem(PREFIX + key, JSON.stringify({ at: Date.now(), rows } satisfies Entry));
    // Les plus anciennes lectures partent au-delà de `offlineReadMaxEntries`.
    const stored = keysOf(store).map((name) => [name, readEntry(store, name)?.at ?? 0] as const);
    stored
      .sort((a, b) => b[1] - a[1])
      .slice(CLIENT_SETTINGS.offlineReadMaxEntries)
      .forEach(([name]) => store.removeItem(name));
  } catch {
    // Stockage plein ou refusé : pas de repli hors ligne pour cette lecture.
  }
}

function readEntry(store: Storage, name: string): Entry | null {
  try {
    const entry = JSON.parse(store.getItem(name) ?? 'null') as Entry | null;
    return entry && Array.isArray(entry.rows) && typeof entry.at === 'number' ? entry : null;
  } catch {
    return null;
  }
}

/** Les dernières lignes gardées pour cette lecture, ou `null`. */
export function recallRows<T>(key: string): T[] | null {
  const store = storage();
  return store ? ((readEntry(store, PREFIX + key)?.rows as T[] | undefined) ?? null) : null;
}

/**
 * Lecture faite hors de `useRows` (ouverture de l'application, règles en vigueur) : `fresh`, la valeur lue, est gardée ;
 * `null` (lecture en échec) rend, hors ligne seulement, la dernière valeur gardée sous `key`.
 */
export function keptRead<T>(key: string, fresh: T | null): T | null {
  if (fresh !== null) rememberRows(key, [fresh]);
  return fresh ?? (isOnline() ? null : (recallRows<T>(key)?.[0] ?? null));
}

/** Efface toutes les lectures gardées (déconnexion). */
export function forgetReads() {
  const store = storage();
  if (!store) return;
  try {
    keysOf(store).forEach((name) => store.removeItem(name));
    store.removeItem(OWNER);
  } catch {
    // Rien à effacer si le stockage est refusé.
  }
}

/** Lie les lectures gardées au compte connecté : celles d'un autre compte sont effacées. */
export function bindReadsToAccount(userId: string) {
  const store = storage();
  if (!store) return;
  try {
    if (store.getItem(OWNER) !== userId) {
      forgetReads();
      store.setItem(OWNER, userId);
    }
  } catch {
    // Voir `forgetReads`.
  }
}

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
