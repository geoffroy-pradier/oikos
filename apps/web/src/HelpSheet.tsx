import { CircleHelp, IconButton, Sheet } from '@oikos/ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { HELP_SCREENS, type HelpScreen } from './help';

/**
 * Aide d'un écran (#1475) : un bouton d'icône, nommé, ouvre une feuille qui dit en une phrase ce que fait
 * l'écran puis chaque terme du glossaire qu'on y croise. Échap, Fermer ou le voile la referment et rendent
 * le foyer au bouton. Aucune lecture, aucune commande : l'aide est écrite dans les catalogues.
 */
export function HelpSheet({ screen }: { screen: HelpScreen }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <>
      <IconButton
        label={t('help.open')}
        icon={<CircleHelp aria-hidden="true" />}
        onClick={() => setOpen(true)}
      />
      <Sheet
        open={open}
        onClose={() => setOpen(false)}
        title={t('help.title')}
        description={t(`help.screens.${screen}`)}
        closeLabel={t('shell.close')}
      >
        <dl className="flex flex-col gap-4 pt-2 [overflow-wrap:anywhere]">
          {HELP_SCREENS[screen].map((term) => (
            <div key={term} className="flex flex-col gap-1">
              <dt className="font-semibold">{t(`help.terms.${term}.name`)}</dt>
              <dd className="text-muted-foreground">{t(`help.terms.${term}.text`)}</dd>
            </div>
          ))}
        </dl>
      </Sheet>
    </>
  );
}
