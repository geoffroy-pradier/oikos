import { Badge, Bell, Sheet } from '@oikos/ui';
import { Link } from '@tanstack/react-router';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { dateTimeFormat } from '../game-time';
import { NOTIFICATION_PATHS } from '../notification-paths';
import { notificationText, type AppNotification } from '../notifications';
import { LoadProblem, Loading } from './LoadProblem';

interface Props {
  open: boolean;
  onClose: () => void;
  list: AppNotification[] | null;
  failed: boolean;
  onRetry: () => Promise<unknown>;
  /** Marque la liste vue sur cet appareil. */
  markSeen: () => void;
  /** Les notifications créées après cet instant, et non lues au compte, sont nouvelles (marque à l'ouverture). */
  since: number;
}

/**
 * Notifications du compte (#760), en feuille depuis l'onglet Messages : titre, phrase composée par le client, date,
 * et l'écran concerné. Les nouvelles, celles que cet appareil n'avait pas encore montrées, sont dites telles ; la
 * liste est marquée vue dès qu'elle est montrée.
 */
export function NotificationsSheet({
  open,
  onClose,
  list,
  failed,
  onRetry,
  markSeen,
  since,
}: Props) {
  const { t, i18n } = useTranslation();
  const time = dateTimeFormat(i18n.language);
  useEffect(() => {
    if (open) markSeen();
  }, [open, markSeen]);
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={t('notifications.title')}
      closeLabel={t('shell.close')}
    >
      <div className="flex flex-col gap-3 pt-2">
        {failed && !list && <LoadProblem onRetry={onRetry} />}
        {!list && !failed && <Loading />}
        {list?.length === 0 && <p className="text-muted-foreground">{t('notifications.none')}</p>}
        {list && list.length > 0 && (
          <ol aria-label={t('notifications.list')} className="flex flex-col gap-2.5">
            {list.map((item) => {
              const { title, body } = notificationText(t, i18n.language, item);
              const fresh = item.readAt === null && item.createdAt > since;
              return (
                <li
                  key={item.id}
                  className="flex flex-col gap-1 rounded-xl border border-border-subtle bg-surface p-3"
                >
                  <p className="flex flex-wrap items-center gap-2 font-semibold">
                    <Bell aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                    {title}
                    {fresh && <Badge tone="primary">{t('notifications.new')}</Badge>}
                  </p>
                  <p className="wrap-anywhere">{body}</p>
                  <p className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm text-muted-foreground">
                    <time dateTime={new Date(item.createdAt).toISOString()}>
                      {time.format(item.createdAt)}
                    </time>
                    <Link
                      to={NOTIFICATION_PATHS[item.type] as '/'}
                      onClick={onClose}
                      className="font-medium text-primary underline"
                    >
                      {t('notifications.open')}
                    </Link>
                  </p>
                </li>
              );
            })}
          </ol>
        )}
      </div>
    </Sheet>
  );
}
