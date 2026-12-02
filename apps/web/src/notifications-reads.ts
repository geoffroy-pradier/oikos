import { CLIENT_SETTINGS } from '@oikos/config/client';
import { useMemo } from 'react';
import { useRows } from './data';
import { NOTIFICATION_COLUMNS, parseNotifications } from './notifications';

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
