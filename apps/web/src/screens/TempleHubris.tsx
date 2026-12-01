import {
  Badge,
  CircleCheck,
  EmptyState,
  Eye,
  Scale,
  TriangleAlert,
  TrendingDown,
  TrendingUp,
} from '@oikos/ui';
import { gameDayDate } from '@oikos/sim';
import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { SectionTitle } from './SectionTitle';
import { useRows } from '../data';
import { useGameTime } from '../game-time';
import { useHouse } from '../house';
import {
  OMEN_COLUMNS,
  parseHubrisTier,
  parseOmens,
  pendingOmen,
  settledOmens,
  tierWord,
  type Omen,
} from '../hubris';
import { useMoney } from '../money';
import { LoadProblem, Loading } from './LoadProblem';

/** Sanctions passées lues : un confort de lecture, pas une règle du jeu. */
const SHOWN = 10;

/** Date civile d'un jour de jeu, dite en UTC comme `gameDayDate` la rend. */
const dayFormat = (language: string) =>
  new Intl.DateTimeFormat(language, { dateStyle: 'long', timeZone: 'UTC' });

/**
 * Hybris et présages de la maison (7.2, #736) : le palier en mots, jamais la jauge (`my_hubris_tier`), ce qui le fait
 * monter et descendre, le présage en attente avec son échéance et le moyen de l'éviter, puis les sanctions passées avec
 * leur effet (`my_omens`). Le texte d'un présage s'affiche brut.
 */
export function TempleHubris() {
  const { t, i18n } = useTranslation();
  const house = useHouse();
  const money = useMoney();
  const now = useGameTime();
  const title = useRef<HTMLHeadingElement>(null);
  const tierRows = useRows<unknown>('my_hubris_tier', 'house_id, tier', 'house_id', {
    house_id: house.id,
  });
  const omenRows = useRows<unknown>('my_omens', OMEN_COLUMNS, 'omen_day', { house_id: house.id });
  const tier = tierRows.rows === null ? null : parseHubrisTier(tierRows.rows, house.id);
  const omens = omenRows.rows === null ? null : parseOmens(omenRows.rows, house.id);
  const failed =
    tierRows.failed ||
    omenRows.failed ||
    (tierRows.rows !== null && tier === null) ||
    (omenRows.rows !== null && omens === null);
  const loading = !failed && (tierRows.rows === null || omenRows.rows === null);
  const english = i18n.language.startsWith('en');
  const day = dayFormat(i18n.language);
  const number = new Intl.NumberFormat(i18n.language);
  const pending = omens ? pendingOmen(omens) : undefined;
  const past = omens ? settledOmens(omens).slice(0, SHOWN) : [];
  const word = tier === null ? null : tierWord(tier);

  const effect = (omen: Omen) => {
    if (omen.outcome === 'averted') return t('hubris.effect.averted');
    switch (omen.model) {
      case 'warehouse_fire':
        if (omen.good_id === null) return t('hubris.effect.warehouse_fire_unknown');
        return t('hubris.effect.warehouse_fire', {
          quantity: number.format(omen.quantity ?? 0),
          good: t(`goods.${omen.good_id ?? ''}`, { defaultValue: omen.good_id ?? '' }),
        });
      case 'lawsuit':
        return t('hubris.effect.lawsuit', { amount: money(omen.oboles ?? 0) });
      case 'artisan_desertion':
        if (omen.resumes_at === null) return t('hubris.effect.artisan_desertion_open');
        if (omen.resumes_at <= now.getTime()) return t('hubris.effect.artisan_desertion_over');
        return t('hubris.effect.artisan_desertion', {
          date: new Intl.DateTimeFormat(i18n.language, {
            dateStyle: 'medium',
            timeStyle: 'short',
          }).format(omen.resumes_at),
        });
      case 'ship_lost':
        return t('hubris.effect.ship_lost');
      default:
        return t('hubris.effect.struck');
    }
  };

  return (
    <>
      <SectionTitle ref={title} tabIndex={-1} icon={<Scale />}>
        {t('hubris.title')}
      </SectionTitle>
      <p className="text-sm text-muted-foreground">{t('hubris.intro')}</p>
      {loading && <Loading />}
      {failed && (
        <LoadProblem
          heading={title}
          onRetry={() => Promise.all([tierRows.reload(), omenRows.reload()])}
        />
      )}
      {word && (
        <div className="flex flex-col gap-2 rounded-xl bg-muted p-4">
          <h3 className="eyebrow">{t('hubris.tierLabel')}</h3>
          <p className="flex flex-wrap items-center gap-2">
            <Badge
              tone={
                tier === 0 ? 'success' : tier === 1 ? 'info' : tier === 2 ? 'warning' : 'danger'
              }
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
      {omens && (
        <>
          <h3 className="eyebrow mt-2">{t('hubris.omen.title')}</h3>
          {pending ? (
            <div
              data-omen-pending
              className="flex flex-col gap-2 rounded-xl bg-warning-subtle p-4 text-foreground"
            >
              <p className="flex items-start gap-2 font-medium">
                <Eye aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-warning" />
                <span>{t('hubris.omen.received')}</span>
              </p>
              {/* Texte brut : React l'échappe, rien n'y est interprété. */}
              <blockquote className="rounded-xl bg-surface-raised px-4 py-3 whitespace-pre-line italic">
                {english ? pending.text_en : pending.text_fr}
              </blockquote>
              <p className="text-sm">
                {t('hubris.omen.due', { date: day.format(gameDayDate(pending.due_day)) })}
              </p>
              <p className="text-sm text-muted-foreground">{t('hubris.omen.avoid')}</p>
            </div>
          ) : (
            <EmptyState compact illustration="noEvent" title={t('hubris.omen.none')} />
          )}
          {past.length > 0 && (
            <>
              <h3 className="eyebrow mt-2">{t('hubris.past.title')}</h3>
              <ol className="flex flex-col">
                {past.map((omen) => (
                  <li
                    key={omen.id}
                    className="relative flex flex-col gap-1.5 border-l-2 border-border-subtle pb-5 pl-5 break-words last:border-transparent last:pb-0"
                  >
                    <span
                      aria-hidden="true"
                      className="absolute top-1 -left-[7px] size-3 rounded-full border-2 border-surface bg-accent"
                    />
                    <p className="text-sm text-muted-foreground">
                      {t('hubris.past.when', { date: day.format(gameDayDate(omen.due_day)) })}
                    </p>
                    <p className="text-sm italic">{english ? omen.text_en : omen.text_fr}</p>
                    <p className="flex items-start gap-2 font-medium">
                      {omen.outcome === 'struck' ? (
                        <TriangleAlert
                          aria-hidden="true"
                          className="mt-0.5 size-4 shrink-0 text-danger"
                        />
                      ) : (
                        <CircleCheck
                          aria-hidden="true"
                          className="mt-0.5 size-4 shrink-0 text-success"
                        />
                      )}
                      <span>{effect(omen)}</span>
                    </p>
                  </li>
                ))}
              </ol>
            </>
          )}
        </>
      )}
    </>
  );
}
