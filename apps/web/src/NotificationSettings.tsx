import {
  effectivePreferences,
  NOTIFICATION_TYPES,
  type NotificationPreferences,
  type NotificationType,
} from '@oikos/contracts';
import { Switch } from '@oikos/ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { setNotificationPreferences } from './api';
import { useRows } from './data';
import { DeviceSubscription } from './DeviceSubscription';

/**
 * Notifications du compte (#760), dans les Réglages : un interrupteur par type (`notifications.setPreferences`, pour
 * tous les appareils ; un type jamais réglé est actif) et le nombre d'appareils abonnés au compte
 * (`my_push_subscriptions`). L'abonnement de cet appareil est au-dessus (`DeviceSubscription`).
 */
export function NotificationSettings({ accessToken }: { accessToken: string }) {
  const { t } = useTranslation();
  const preferenceRead = useRows<{ type: string; enabled: boolean }>(
    'my_notification_preferences',
    'type, enabled',
    'type',
  );
  const deviceRead = useRows<{ id: string }>('my_push_subscriptions', 'id', 'created_at');
  const [saved, setSaved] = useState<NotificationPreferences | null>(null);
  const [busy, setBusy] = useState<NotificationType | null>(null);
  const [status, setStatus] = useState<{ text: string; failed: boolean }>({
    text: '',
    failed: false,
  });
  const preferences =
    saved ?? (preferenceRead.rows ? effectivePreferences(preferenceRead.rows) : null);
  const devices = deviceRead.rows?.length;

  async function toggle(type: NotificationType, enabled: boolean) {
    setBusy(type);
    setStatus({ text: '', failed: false });
    const answer = await setNotificationPreferences(
      { preferences: { [type]: enabled } },
      accessToken,
    );
    setBusy(null);
    if (answer.ok) {
      setSaved(answer.data.preferences);
      setStatus({ text: t('notifications.saved'), failed: false });
    } else setStatus({ text: t('notifications.saveFailed'), failed: true });
  }

  return (
    <section aria-labelledby="settings-notifications-title" className="flex flex-col gap-3">
      <h3 id="settings-notifications-title" className="text-sm font-medium">
        {t('notifications.title')}
      </h3>
      <p className="text-sm text-muted-foreground">{t('notifications.intro')}</p>
      <DeviceSubscription
        accessToken={accessToken}
        devices={devices}
        onChanged={() => void deviceRead.reload()}
      />
      {devices !== undefined && (
        <p className="text-sm">
          {devices > 0
            ? t('notifications.devices', { count: devices })
            : t('notifications.noDevice')}
        </p>
      )}
      {preferenceRead.failed && !preferences && (
        <p role="alert" className="text-sm text-danger">
          {t('notifications.loadFailed')}
        </p>
      )}
      {preferences && (
        <div
          role="group"
          aria-label={t('notifications.typesLabel')}
          className="flex flex-col gap-3"
        >
          {NOTIFICATION_TYPES.map((type) => (
            <Switch
              key={type}
              label={t(`notifications.types.${type}`)}
              checked={preferences[type]}
              disabled={busy === type}
              onCheckedChange={(enabled) => void toggle(type, enabled)}
            />
          ))}
        </div>
      )}
      {/* Régions présentes avant leur texte : le résultat est annoncé. */}
      <p role="status" className="text-sm text-muted-foreground empty:sr-only">
        {status.failed ? '' : status.text}
      </p>
      <p role="alert" className="text-sm font-semibold text-danger empty:sr-only">
        {status.failed ? status.text : ''}
      </p>
    </section>
  );
}
