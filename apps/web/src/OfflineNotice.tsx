import { WifiOff } from '@oikos/ui';
import { useTranslation } from 'react-i18next';
import { useOnline } from './offline';

/** Hors ligne : dit que l'écran montre les dernières données lues et que toute action est coupée. */
export function OfflineNotice() {
  const { t } = useTranslation();
  if (useOnline()) return null;
  return (
    <div
      role="status"
      className="mb-4 flex items-start gap-3 rounded-xl border border-border-subtle bg-surface p-4 text-sm"
    >
      <WifiOff aria-hidden="true" className="mt-0.5 size-5 shrink-0" />
      <div>
        <p className="font-medium">{t('offline.title')}</p>
        <p className="text-muted-foreground">{t('offline.body')}</p>
      </div>
    </div>
  );
}
