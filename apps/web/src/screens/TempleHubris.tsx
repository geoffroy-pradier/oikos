import { Badge, CircleCheck, Scale, TriangleAlert, TrendingDown, TrendingUp } from '@oikos/ui';
import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { SectionTitle } from './SectionTitle';
import { useRows } from '../data';
import { useHouse } from '../house';
import { parseHubrisTier, tierWord } from '../hubris';
import { LoadProblem, Loading } from './LoadProblem';

/** Teinte de la pastille : le palier se lit toujours dans son mot, jamais à la seule couleur. */
const tone = (tier: number) =>
  tier === 0 ? 'success' : tier === 1 ? 'info' : tier === 2 ? 'warning' : 'danger';

/**
 * Hybris de la maison (7.2, #736) : le palier en mots, jamais la jauge (`my_hubris_tier`), puis ce qui le fait monter
 * et descendre. Les présages de Némésis viennent dans la même carte.
 */
export function TempleHubris() {
  const { t } = useTranslation();
  const house = useHouse();
  const title = useRef<HTMLHeadingElement>(null);
  const tierRows = useRows<unknown>('my_hubris_tier', 'house_id, tier', 'house_id', {
    house_id: house.id,
  });
  const tier = tierRows.rows === null ? null : parseHubrisTier(tierRows.rows, house.id);
  const failed = tierRows.failed || (tierRows.rows !== null && tier === null);
  const loading = !failed && tierRows.rows === null;
  const word = tier === null ? null : tierWord(tier);

  return (
    <>
      <SectionTitle ref={title} tabIndex={-1} icon={<Scale />}>
        {t('hubris.title')}
      </SectionTitle>
      <p className="text-sm text-muted-foreground">{t('hubris.intro')}</p>
      {loading && <Loading />}
      {failed && <LoadProblem heading={title} onRetry={() => tierRows.reload()} />}
      {word && tier !== null && (
        <div className="flex flex-col gap-2 rounded-xl bg-muted p-4">
          <h3 className="eyebrow">{t('hubris.tierLabel')}</h3>
          <p>
            <Badge
              tone={tone(tier)}
              icon={
                tier === 0 ? (
                  <CircleCheck aria-hidden="true" />
                ) : (
                  <TriangleAlert aria-hidden="true" />
                )
              }
            >
              {t(`hubris.tier.${word}.name`)}
            </Badge>
          </p>
          <p>{t(`hubris.tier.${word}.text`)}</p>
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex items-start gap-2">
          <TrendingUp aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-danger" />
          <p className="text-sm">
            <span className="font-medium">{t('hubris.raises.title')}</span>{' '}
            <span className="text-muted-foreground">{t('hubris.raises.text')}</span>
          </p>
        </div>
        <div className="flex items-start gap-2">
          <TrendingDown aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-success" />
          <p className="text-sm">
            <span className="font-medium">{t('hubris.lowers.title')}</span>{' '}
            <span className="text-muted-foreground">{t('hubris.lowers.text')}</span>
          </p>
        </div>
      </div>
    </>
  );
}
