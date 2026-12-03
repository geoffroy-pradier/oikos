import type { AdminIndicators } from '@oikos/contracts';
import { Button, Card, cn, PageHeader, RefreshCw, Target, TriangleAlert } from '@oikos/ui';
import { useTranslation } from 'react-i18next';
import { LoadError } from '../LoadError';
import { ALERT } from '../ui';
import { useAdmin } from '../useAdmin';
import { SectionTitle } from './SectionTitle';

type Row = AdminIndicators['indicators'][number];
const key = (row: Row) => `${row.id}${row.days ?? ''}`;

/**
 * Module Indicateurs (15.1 ; spécification 18 ; #1488) : les mesures de réussite, chacune avec sa cible de la
 * configuration. Des agrégats seulement. Une cible non tenue est annoncée par une alerte écrite, jamais par la seule
 * couleur ; une mesure sans joueur à compter est dite inconnue, une mesure sans source en base est dite non mesurée,
 * jamais remplacée par un zéro.
 */
export function Indicators({ accessToken }: { accessToken: string }) {
  const { t, i18n } = useTranslation();
  const { data, error, reload } = useAdmin<AdminIndicators>('indicators', accessToken);
  const header = (
    <>
      <PageHeader
        title={t('indicators.title')}
        subtitle={data && t('indicators.intro')}
        action={
          <Button
            variant="secondary"
            icon={<RefreshCw aria-hidden="true" />}
            onClick={() => void reload()}
          >
            {t('app.refresh')}
          </Button>
        }
      />
      {error && <LoadError code={error} onRetry={() => void reload()} />}
      {error && data && <p className="text-sm font-semibold">{t('indicators.stale')}</p>}
    </>
  );
  if (!data) {
    return (
      <>
        {header}
        {!error && <p>{t('app.loading')}</p>}
      </>
    );
  }

  const lang = i18n.language;
  const number = new Intl.NumberFormat(lang, { maximumFractionDigits: 2 });
  const percent = new Intl.NumberFormat(lang, { style: 'percent', maximumFractionDigits: 1 });
  const euro = new Intl.NumberFormat(lang, {
    style: 'currency',
    currency: 'EUR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 4,
  });
  /** Valeur rendue selon son unité : points de base en pourcentage, millionièmes d'euro en euros. */
  const shown = ({ unit }: Row, amount: number) =>
    unit === 'share'
      ? percent.format(amount / 10_000)
      : unit === 'cost'
        ? euro.format(amount / 1_000_000)
        : number.format(amount);
  const name = (row: Row) =>
    t(`indicators.names.${row.id}`, { count: row.days ?? data.costWindowDays });
  const targetOf = (row: Row) =>
    t(`indicators.target.${row.bound}`, { target: shown(row, row.target) });
  const missed = data.indicators.filter((row) => row.status === 'missed');

  return (
    <>
      {header}
      <p className="text-sm">{t('indicators.window', { count: data.windowDays })}</p>
      {missed.length > 0 && (
        <section
          role="alert"
          aria-labelledby="indicators-alerts"
          className={cn(ALERT, 'font-normal')}
        >
          <SectionTitle
            id="indicators-alerts"
            icon={<TriangleAlert />}
            className="text-sm [&_svg]:size-4 [&_svg]:text-current"
          >
            {t('indicators.alerts', { count: missed.length })}
          </SectionTitle>
          <ul className="list-disc pl-5">
            {missed.map((row) => (
              <li key={key(row)} className="wrap-anywhere">
                <a href={`#indicator-${key(row)}`} className="underline">
                  {name(row)}
                </a>
                {t('indicators.alertItem', {
                  value: shown(row, row.value ?? 0),
                  target: targetOf(row),
                })}
              </li>
            ))}
          </ul>
        </section>
      )}
      <ul className="grid gap-3 lg:grid-cols-2">
        {data.indicators.map((row) => (
          <li key={key(row)} id={`indicator-${key(row)}`}>
            <Card className="flex h-full flex-col gap-1 p-4">
              <SectionTitle icon={<Target />} className="text-base wrap-anywhere">
                {name(row)}
              </SectionTitle>
              <p className="text-2xl font-semibold tabular-nums">
                {row.value === null ? t('indicators.noValue') : shown(row, row.value)}
              </p>
              <p className="text-sm">{targetOf(row)}</p>
              <p className="text-sm font-semibold">{t(`indicators.status.${row.status}`)}</p>
              {row.numerator !== null && row.denominator !== null && (
                <p className="text-sm text-muted-foreground">
                  {row.unit === 'cost'
                    ? t('indicators.detailCost', {
                        total: euro.format(row.numerator / 1_000_000),
                        count: row.denominator,
                      })
                    : t('indicators.detail', { n: row.numerator, count: row.denominator })}
                </p>
              )}
              {row.status === 'unmeasured' && (
                <p className="text-sm text-muted-foreground">{t(`indicators.why.${row.id}`)}</p>
              )}
            </Card>
          </li>
        ))}
      </ul>
    </>
  );
}
