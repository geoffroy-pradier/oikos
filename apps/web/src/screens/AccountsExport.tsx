import { Button, Download, StatusRegion } from '@oikos/ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type * as AccountsExportModule from '../accounts-export';
import { useHouse } from '../house';
import { usePatron } from '../patron';

/** Nom de fichier sûr tiré du nom de la maison : lettres latines sans accent, chiffres et tirets. */
const fileSlug = (name: string) =>
  name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'oikos';

/**
 * Export des comptes en CSV (9, #752), offert au seul Mécène : la base ne rend les écritures qu'à lui. Le fichier
 * n'est remis qu'entier ; une lecture en échec est annoncée et se réessaie du même bouton.
 */
export function AccountsExport() {
  const { t } = useTranslation();
  const house = useHouse();
  const patron = usePatron();
  const [state, setState] = useState<'idle' | 'busy' | 'failed' | 'unloaded'>('idle');
  if (!patron) return null;
  const run = async () => {
    setState('busy');
    // Chargé à la demande, avec son client de données : rien n'en pèse sur l'écran tant que rien n'est exporté. Un
    // module qui ne se charge pas (réseau coupé, version remplacée) rend le bouton et le dit.
    let exporter: typeof AccountsExportModule;
    try {
      exporter = await import('../accounts-export');
    } catch {
      return setState('unloaded');
    }
    const { accountsCsv, readAccountsExport, saveFile } = exporter;
    const data = await readAccountsExport(house.id);
    if (!data) return setState('failed');
    saveFile(t('accounts.export.file', { name: fileSlug(house.name) }), accountsCsv(data, t));
    setState('idle');
  };
  return (
    <section aria-label={t('accounts.export.action')} className="flex flex-col items-start gap-2">
      <p className="text-sm text-muted-foreground">{t('accounts.export.hint')}</p>
      <Button
        variant="secondary"
        icon={<Download aria-hidden="true" />}
        disabled={state === 'busy'}
        onClick={() => void run()}
      >
        {t(state === 'busy' ? 'accounts.export.busy' : 'accounts.export.action')}
      </Button>
      <StatusRegion role="alert" tone="danger">
        {state === 'failed' && t('accounts.export.failed')}
        {state === 'unloaded' && t('accounts.export.unloaded')}
      </StatusRegion>
    </section>
  );
}
