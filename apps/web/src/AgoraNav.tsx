import { cn, PILL_FRAME, PILL_ROW, pillClass } from '@oikos/ui';
import { Link, useRouterState } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';

/** Rubriques de l'onglet Agora, dans l'ordre des pastilles. */
const SECTIONS = [
  { id: 'markets', to: '/agora' },
  { id: 'merchants', to: '/agora/marchands' },
  { id: 'banks', to: '/agora/banques' },
] as const;

/** Sous-sections de l'onglet Agora en pastilles (ADR 0011) : des liens, celui de l'écran ouvert porte `aria-current`. */
export function AgoraNav({ className }: { className?: string }) {
  const { t } = useTranslation();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  return (
    <div className={cn(PILL_FRAME, className)}>
      <nav aria-label={t('banks.nav.label')} className={PILL_ROW}>
        {SECTIONS.map((section) => {
          const current = pathname.replace(/\/+$/, '') === section.to;
          return (
            <Link
              key={section.id}
              to={section.to}
              aria-current={current ? 'page' : undefined}
              activeOptions={{ exact: true, includeSearch: false }}
              className={pillClass(current)}
            >
              {t(`banks.nav.${section.id}`)}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
