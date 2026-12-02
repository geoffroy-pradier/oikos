import { CLIENT_SETTINGS } from '@oikos/config/client';
import { useCallback, useMemo, useState } from 'react';
import { useRows } from './data';
import {
  markNotificationsRead,
  NOTIFICATION_COLUMNS,
  NOTIFICATIONS_READ_EVENT,
  parseNotifications,
  readNotificationMark,
  unreadNotifications,
} from './notifications';

/**
 * Les dernières notifications du compte (`public.my_notifications`, #759), de la plus récente à la plus ancienne ;
 * `list` vaut `null` tant que rien n'a été lu.
 */
export function useNotifications() {
  const read = useRows<unknown>(
    'my_notifications',
    NOTIFICATION_COLUMNS,
    'created_at',
    {},
    {
      limit: CLIENT_SETTINGS.notificationsListed,
    },
  );
  const list = useMemo(
    () => (read.rows === null ? null : parseNotifications(read.rows)),
    [read.rows],
  );
  return { list, failed: read.failed, reload: read.reload };
}

/**
 * Les notifications de l'onglet Messages (#760) : la liste, ses non lus, et de quoi la marquer vue sur cet appareil
 * (`markSeen`), ce que la pastille de la navigation apprend aussitôt. `seen` est la marque en vigueur.
 */
export function useNotificationInbox(houseId: string) {
  const { list, failed, reload } = useNotifications();
  const [seen, setSeen] = useState(() => readNotificationMark(houseId));
  const unread = list ? unreadNotifications(list, seen, CLIENT_SETTINGS.notificationsListed) : null;
  const markSeen = useCallback(() => {
    const newest = list?.[0]?.createdAt;
    if (newest === undefined) return;
    markNotificationsRead(houseId, newest);
    setSeen(readNotificationMark(houseId));
    window.dispatchEvent(new Event(NOTIFICATIONS_READ_EVENT));
  }, [houseId, list]);
  return { list, failed, reload, unread, seen, markSeen };
}
