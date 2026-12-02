import { notificationTypeSchema, type NotificationType } from '@oikos/contracts';
import type { TFunction } from 'i18next';
import { z } from 'zod';
import type { Unread } from './chat';
import type { KeyStorage } from './pending-keys';

export const NOTIFICATION_COLUMNS = 'id, type, params, created_at, read_at';
/** Annoncé quand la liste est montrée : le nombre de non lus de l'onglet Messages se met à jour. */
export const NOTIFICATIONS_READ_EVENT = 'oikos:notifications-read';

export interface AppNotification {
  id: string;
  type: NotificationType;
  params: Record<string, unknown>;
  createdAt: number;
  readAt: number | null;
}

const instant = z.string().transform((text) => Date.parse(text));
const rowSchema = z.object({
  id: z.string().min(1),
  type: notificationTypeSchema,
  params: z.record(z.string(), z.unknown()),
  created_at: instant.refine(Number.isFinite),
  read_at: instant.refine(Number.isFinite).nullable(),
});

/** Les notifications lues, de la plus récente à la plus ancienne ; une ligne que le client ne comprend pas est ignorée. */
export function parseNotifications(rows: readonly unknown[]): AppNotification[] {
  return rows
    .flatMap((row) => {
      const parsed = rowSchema.safeParse(row);
      return parsed.success
        ? [
            {
              id: parsed.data.id,
              type: parsed.data.type,
              params: parsed.data.params,
              createdAt: parsed.data.created_at,
              readAt: parsed.data.read_at,
            },
          ]
        : [];
    })
    .sort((a, b) => b.createdAt - a.createdAt || b.id.localeCompare(a.id));
}

/**
 * Non lues : ni lues côté compte (`read_at`), ni vues sur cet appareil depuis `mark`. `atLeast` quand la lecture est
 * pleine (`limit`) et que sa plus ancienne notification est non lue : d'autres, plus anciennes, ont pu échapper au compte.
 */
export function unreadNotifications(
  list: readonly AppNotification[],
  mark: number,
  limit: number,
): Unread {
  const isUnread = (item: AppNotification) => item.readAt === null && item.createdAt > mark;
  const oldest = list.at(-1);
  return {
    count: list.filter(isUnread).length,
    atLeast: list.length >= limit && oldest !== undefined && isUnread(oldest),
  };
}

// Instant jusqu'où la liste a été vue sur cet appareil, par maison. Comme les marques des canaux (`chat.ts`) : sans
// stockage, la mémoire de la page les garde.
const memory = new Map<string, number>();
const key = (houseId: string) => `oikos.notifications.read.${houseId}`;
const localStore = () => window.localStorage;

export function readNotificationMark(
  houseId: string,
  storage: () => KeyStorage | undefined = localStore,
): number {
  try {
    const stored = storage()?.getItem(key(houseId));
    if (stored === undefined) return memory.get(houseId) ?? 0;
    const parsed = Number(stored);
    return Number.isFinite(parsed) ? parsed : 0;
  } catch {
    return memory.get(houseId) ?? 0;
  }
}

/** La liste est vue jusqu'à `at` ; une marque ne recule jamais. */
export function markNotificationsRead(
  houseId: string,
  at: number,
  storage: () => KeyStorage | undefined = localStore,
): void {
  if (readNotificationMark(houseId, storage) >= at) return;
  try {
    const store = storage();
    if (!store) throw new Error('no storage');
    store.setItem(key(houseId), String(at));
    memory.delete(houseId);
  } catch {
    memory.set(houseId, at);
  }
}

/**
 * Titre et phrase d'une notification, composés par le client dans sa langue d'après le type et les variables
 * (identifiants et nombres, jamais un nom de joueur) : mêmes gabarits que ceux des envois (`apps/engine`). Un nom de
 * cité, de bien ou de genre inconnu est dit par son identifiant.
 */
export function notificationText(
  t: TFunction,
  language: string,
  { type, params }: Pick<AppNotification, 'type' | 'params'>,
): { title: string; body: string } {
  const text = (name: string) => String(params[name] ?? '');
  const number = (name: string) => new Intl.NumberFormat(language).format(Number(params[name]));
  const known = (group: string, id: string) => t(`${group}.${id}`, { defaultValue: id });
  const city = known('cities', text('city'));
  const title = t(`notifications.types.${type}`);
  const body = (path: string, values: Record<string, unknown> = {}) =>
    t(`notifications.body.${path}`, { city, ...values });
  switch (type) {
    case 'order_executed':
      return {
        title,
        body: body(text('side') === 'buy' ? 'order_executed.buy' : 'order_executed.sell', {
          good: known('goods', text('good')),
          quantity: number('quantity'),
          price: number('price'),
        }),
      };
    case 'vote_opened':
      return {
        title,
        // Un genre de vote que le client ne connaît pas se dit d'une phrase générale, jamais par sa clé.
        body: t(`notifications.body.vote_opened.${text('kind')}`, {
          city,
          defaultValue: t('notifications.body.vote_opened.other', { city }),
        }),
      };
    case 'liturgy_assigned':
      return {
        title,
        body: body('liturgy_assigned', {
          genre: known('notifications.genres', text('genre')),
          due: number('due'),
        }),
      };
    case 'loan_due':
      return {
        title,
        body: body('loan_due', {
          count: Number(params['days']),
          outstanding: number('outstanding'),
        }),
      };
    case 'omen':
      return { title, body: body('omen', { count: Number(params['days']) }) };
    case 'ship_arrived':
      return { title, body: body('ship_arrived') };
  }
}
