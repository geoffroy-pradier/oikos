import { Ban, Bell, Button } from '@oikos/ui';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { subscribeDevice, unsubscribeDevice } from './api';
import { vapidPublicKey } from './push-config';
import {
  deviceName,
  localSubscription,
  pushSupport,
  subscribeHere,
  subscribeInput,
} from './push-device';

interface Props {
  accessToken: string;
  /** Appareils que le compte garde côté serveur ; `undefined` tant qu'ils ne sont pas lus. */
  devices: number | undefined;
  /** Relit la liste des appareils du compte après un abonnement ou un désabonnement. */
  onChanged: () => void;
}

type Permission = NotificationPermission | 'unavailable';
const KNOWN_ERRORS = ['PUSH_SERVICE_NOT_ALLOWED'];

/**
 * Abonnement de cet appareil aux notifications (#760). L'autorisation du navigateur n'est demandée que sur le geste du
 * joueur (« Activer sur cet appareil »), puis l'appareil est abonné au service push et à l'API
 * (`notifications.subscribe`). Un navigateur sans notifications, un serveur sans clé VAPID ou une autorisation refusée
 * par le navigateur sont dits à l'écran, sans bouton qui ne mènerait nulle part.
 */
export function DeviceSubscription({ accessToken, devices, onChanged }: Props) {
  const { t } = useTranslation();
  const support = pushSupport();
  const [permission, setPermission] = useState<Permission>(() =>
    support === 'supported' ? Notification.permission : 'unavailable',
  );
  // Abonnement de ce navigateur au service push, `null` tant qu'il n'est pas lu.
  const [local, setLocal] = useState<boolean | null>(support === 'supported' ? null : false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ text: string; failed: boolean }>({
    text: '',
    failed: false,
  });

  useEffect(() => {
    if (support !== 'supported') return;
    let current = true;
    void localSubscription().then(
      (subscription) => current && setLocal(subscription !== null),
      () => current && setLocal(false),
    );
    return () => {
      current = false;
    };
  }, [support]);

  // Abonné ici, et encore connu du compte : un appareil que le serveur a retiré (expiré, repris par un autre compte)
  // se propose de nouveau à l'abonnement.
  const on = permission === 'granted' && local === true && devices !== 0;
  const state =
    support !== 'supported'
      ? support
      : permission === 'denied'
        ? 'denied'
        : local === null
          ? null
          : on
            ? 'on'
            : 'off';

  const fail = (key: string) =>
    setResult({ text: t(`notifications.device.errors.${key}`), failed: true });

  async function enable() {
    const key = vapidPublicKey();
    if (!key) return;
    setBusy(true);
    setResult({ text: '', failed: false });
    try {
      const granted = await Notification.requestPermission();
      setPermission(granted);
      if (granted !== 'granted') return granted === 'default' ? fail('notGranted') : undefined;
      const subscription = await subscribeHere(key);
      const input = subscription && subscribeInput(subscription, deviceName(navigator.userAgent));
      if (!input) return fail('noWorker');
      const answer = await subscribeDevice(input, accessToken);
      if (!answer.ok)
        return fail(KNOWN_ERRORS.includes(answer.error.code) ? answer.error.code : 'failed');
      setLocal(true);
      setResult({ text: t('notifications.device.enabled'), failed: false });
      onChanged();
    } catch {
      fail('failed');
    } finally {
      setBusy(false);
    }
  }

  async function disable() {
    setBusy(true);
    setResult({ text: '', failed: false });
    try {
      const subscription = await localSubscription();
      if (subscription) {
        const answer = await unsubscribeDevice({ endpoint: subscription.endpoint }, accessToken);
        if (!answer.ok) return fail('failed');
        await subscription.unsubscribe();
      }
      setLocal(false);
      setResult({ text: t('notifications.device.disabled'), failed: false });
      onChanged();
    } catch {
      fail('failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-2">
      {state && (
        <p id="settings-device-state" className="text-sm">
          {t(`notifications.device.state.${state}`)}
        </p>
      )}
      {(state === 'off' || state === 'on') && (
        <Button
          variant="secondary"
          icon={state === 'on' ? <Ban aria-hidden="true" /> : <Bell aria-hidden="true" />}
          aria-describedby="settings-device-state"
          loading={busy}
          onClick={() => void (state === 'on' ? disable() : enable())}
        >
          {t(state === 'on' ? 'notifications.device.disable' : 'notifications.device.enable')}
        </Button>
      )}
      {/* Régions présentes avant leur texte : le résultat est annoncé. */}
      <p role="status" className="text-sm text-muted-foreground empty:sr-only">
        {result.failed ? '' : result.text}
      </p>
      <p role="alert" className="text-sm font-semibold text-danger empty:sr-only">
        {result.failed ? result.text : ''}
      </p>
    </div>
  );
}
