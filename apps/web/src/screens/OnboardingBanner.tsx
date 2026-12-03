import { ONBOARDING } from '@oikos/config/client';
import { Button, Check, cn, X } from '@oikos/ui';
import { Link } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useRows } from '../data';
import { useHouse } from '../house';
import {
  hideOnboarding,
  onboardingHidden,
  onboardingProgress,
  ONBOARDING_ORDER_COLUMNS,
} from '../onboarding';

/** Chemin de chaque écran de l'accueil (`ONBOARDING_SCREENS`). */
const PATHS = { sites: '/sites', agora: '/agora' } as const;

/**
 * Accueil guidé (#1473) : trois gestes jusqu'à une première vente, lus dans les vues du joueur. Le bandeau ne
 * bloque aucune commande, se masque (mémorisé par maison sur l'appareil) et disparaît quand tout est fait. Pendant
 * une lecture ou après un échec de lecture, il se tait : il ne dit jamais une étape à faire sur une lecture douteuse.
 * `screen` : l'écran qui l'affiche, pour ne pas renvoyer le joueur là où il est. `changes` : compteur que l'écran
 * incrémente après une commande, pour relire les étapes sans attendre un changement d'écran.
 */
export function OnboardingBanner({
  screen,
  changes = 0,
}: {
  screen: 'home' | 'sites' | 'agora';
  changes?: number;
}) {
  const { t } = useTranslation();
  const house = useHouse();
  const [hidden, setHidden] = useState(() => onboardingHidden(house.id));
  // Masqué : plus aucune lecture.
  const filter = hidden ? null : {};
  const sites = useRows<{ id: string }>('my_sites', 'id', 'id', filter);
  const inventories = useRows<{ id: string }>('my_inventories', 'id', 'id', filter);
  const orders = useRows<{ side: string; quantity: number; remaining: number }>(
    'my_orders',
    ONBOARDING_ORDER_COLUMNS,
    'created_at',
    hidden ? null : { side: 'sell' },
  );
  const reads = useRef([sites.reload, inventories.reload, orders.reload]);
  reads.current = [sites.reload, inventories.reload, orders.reload];
  const seen = useRef(changes);
  useEffect(() => {
    if (seen.current === changes) return;
    seen.current = changes;
    void Promise.all(reads.current.map((reload) => reload()));
  }, [changes]);
  if (hidden || !sites.rows || !inventories.rows || !orders.rows) return null;
  if (sites.failed || inventories.failed || orders.failed) return null;
  const { steps, current } = onboardingProgress({
    sites: sites.rows,
    inventories: inventories.rows,
    orders: orders.rows,
  });
  if (!current) return null;
  const position = steps.findIndex((entry) => entry.step.id === current.id) + 1;

  return (
    <section
      aria-label={t('onboarding.title')}
      className="flex flex-col gap-3 break-words rounded-lg border border-border bg-surface p-3"
    >
      {/* Le bouton passe sous le texte quand la place manque (360 px, police agrandie) : rien ne déborde. */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1 basis-40">
          <p className="font-semibold">{t('onboarding.title')}</p>
          <p className="text-muted-foreground">
            {t('onboarding.intro', { minutes: ONBOARDING.minutes })}
          </p>
        </div>
        <Button
          variant="ghost"
          icon={<X aria-hidden="true" />}
          onClick={() => {
            hideOnboarding(house.id);
            setHidden(true);
          }}
        >
          {t('onboarding.hide')}
        </Button>
      </div>
      <ol className="flex flex-col gap-1">
        {steps.map(({ step, done }, index) => (
          <li
            key={step.id}
            aria-current={step.id === current.id ? 'step' : undefined}
            className={cn(
              'flex items-center gap-2',
              step.id === current.id ? 'font-semibold' : 'text-muted-foreground',
            )}
          >
            <span aria-hidden="true" className="w-5 shrink-0 text-center">
              {done ? <Check className="inline size-4" /> : index + 1}
            </span>
            <span>{t(`onboarding.steps.${step.id}.label`)}</span>
            {done && <span className="sr-only">{t('onboarding.done')}</span>}
          </li>
        ))}
      </ol>
      <p>
        <span className="text-muted-foreground">
          {t('onboarding.progress', { current: position, total: steps.length })}
          {' — '}
        </span>
        {t(`onboarding.steps.${current.id}.hint`)}
      </p>
      {screen !== current.screen && (
        <p>
          <Link
            to={PATHS[current.screen]}
            className="font-semibold text-primary underline underline-offset-4"
          >
            {t(`onboarding.go.${current.screen}`)}
          </Link>
        </p>
      )}
    </section>
  );
}
