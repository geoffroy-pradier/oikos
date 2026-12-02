import {
  Button,
  ChevronRight,
  LogOut,
  Moon,
  MonitorSmartphone,
  SegmentedControl,
  Sheet,
  ShoppingCart,
  Sun,
} from '@oikos/ui';
import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { BirthSettings } from './BirthSettings';
import { useHouse } from './house';
import { LanguageSelect } from './LanguageSelect';
import { NotificationSettings } from './NotificationSettings';
import { THEME_CHOICES, type ThemeChoice } from './preferences';

const THEME_ICONS = {
  light: <Sun aria-hidden="true" />,
  dark: <Moon aria-hidden="true" />,
  system: <MonitorSmartphone aria-hidden="true" />,
} as const;

interface Props {
  open: boolean;
  onClose: () => void;
  theme: ThemeChoice;
  onTheme: (choice: ThemeChoice) => void;
  onSignOut: () => void;
}

/**
 * Réglages du joueur, en feuille : lien vers la Boutique, thème (clair, sombre, celui de l'appareil), langue, notifications, naissance déclarée et déconnexion.
 * Échap, Fermer ou le voile la referment et rendent le foyer au bouton Réglages (`Sheet`).
 */
export function SettingsSheet({ open, onClose, theme, onTheme, onSignOut }: Props) {
  const { t } = useTranslation();
  const { accessToken } = useHouse();
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={t('shell.settings')}
      closeLabel={t('shell.close')}
      footer={
        <Button variant="secondary" icon={<LogOut aria-hidden="true" />} onClick={onSignOut}>
          {t('app.signOut')}
        </Button>
      }
    >
      <div className="flex flex-col gap-6 pt-2">
        {/* La boutique est un écran : le lien ferme la feuille et s'y rend. */}
        <Link
          to="/boutique"
          onClick={onClose}
          className="flex min-h-14 items-center gap-3 rounded-xl border border-border bg-surface-raised px-4 py-2 shadow-sm transition-colors duration-(--motion-fast) hover:bg-muted"
        >
          <ShoppingCart aria-hidden="true" className="size-5 shrink-0 text-accent" />
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="font-medium">{t('shop.link')}</span>
            <span className="text-sm text-muted-foreground">{t('shop.linkHint')}</span>
          </span>
          <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        </Link>
        <div className="flex flex-col gap-2">
          <p className="text-sm font-medium" aria-hidden="true">
            {t('shell.theme')}
          </p>
          <SegmentedControl
            label={t('shell.theme')}
            value={theme}
            onValueChange={(value) => onTheme(value as ThemeChoice)}
            options={THEME_CHOICES.map((choice) => ({
              value: choice,
              label: t(`shell.themes.${choice}`),
              icon: THEME_ICONS[choice],
            }))}
          />
        </div>
        <LanguageSelect field accessToken={accessToken} />
        <NotificationSettings accessToken={accessToken} />
        <BirthSettings accessToken={accessToken} />
      </div>
    </Sheet>
  );
}
