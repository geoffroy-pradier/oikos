import type { SimulationIndicatorGroup, SimulationReport } from '@oikos/contracts';
import {
  Card,
  ChevronRight,
  Coins,
  DataTable,
  Percent,
  Scale,
  ShieldCheck,
  type Icon,
  type SortDirection,
  Table2,
  TriangleAlert,
  TrendingUp,
  Users,
  Waves,
} from '@oikos/ui';
import { useTranslation } from 'react-i18next';
import {
  barScale,
  GROUP_UNITS,
  reportGroups,
  type IndicatorGroup,
  type IndicatorRow,
  type IndicatorUnit,
} from '../simulation-report';
import { SectionTitle } from './SectionTitle';

const ICONS: Record<SimulationIndicatorGroup, Icon> = {
  inflation: TrendingUp,
  supply: Coins,
  flow: Waves,
  coverage: ShieldCheck,
  population: Users,
  margin: Percent,
  gini: Scale,
};

/** Chiffres d'un rapport dans la langue de l'écran : entiers, parts (points de base) et rapport de Gini. */
function useFormats() {
  const { i18n } = useTranslation();
  const make = (sign: Intl.NumberFormatOptions) => ({
    count: new Intl.NumberFormat(i18n.language, sign),
    percent: new Intl.NumberFormat(i18n.language, {
      ...sign,
      style: 'percent',
      maximumFractionDigits: 2,
    }),
    ratio: new Intl.NumberFormat(i18n.language, {
      ...sign,
      minimumFractionDigits: 3,
      maximumFractionDigits: 3,
    }),
  });
  const [plain, signed] = [make({}), make({ signDisplay: 'exceptZero' })];
  const relative = new Intl.NumberFormat(i18n.language, {
    signDisplay: 'exceptZero',
    style: 'percent',
    maximumFractionDigits: 1,
  });
  return {
    read: (unit: IndicatorUnit, value: number, withSign = false) =>
      (withSign ? signed : plain)[unit].format(unit === 'count' ? value : value / 10_000),
    /** Écart relatif du banc, en pourcents de la référence (12,5 pour 12,5 %). */
    relative: (value: number) => relative.format(value / 100),
  };
}

/**
 * Rapport d'une simulation terminée (15.1) : pour chaque groupe d'indicateurs, un graphique qui met la référence et
 * la candidate côte à côte, doublé de son tableau (toutes les lignes, avec l'écart). Le dessin est décoratif pour un
 * lecteur d'écran : il lit le résumé, puis le tableau.
 */
export function SimulationReportView({ report }: { report: SimulationReport }) {
  const { t, i18n } = useTranslation();
  const groups = reportGroups(report);
  return (
    <div className="flex flex-col gap-6">
      <p className="text-sm text-muted-foreground">
        {t('simulator.report.meta', { days: report.days, seed: report.seed })}
      </p>
      {report.unsimulated.length > 0 && (
        <div className="rounded-xl bg-surface-raised p-3 text-sm wrap-break-word">
          <p className="flex items-center gap-2 font-semibold">
            <TriangleAlert aria-hidden="true" className="size-4 shrink-0 text-warning" />
            {t('simulator.report.unsimulated')}
          </p>
          <p className="text-muted-foreground">{t('simulator.report.unsimulatedHint')}</p>
          <ul className="mt-1 list-disc pl-5">
            {report.unsimulated.map((path) => (
              <li key={path}>
                <code>{path}</code>
              </li>
            ))}
          </ul>
        </div>
      )}
      {groups.length === 0 && <p>{t('simulator.report.empty')}</p>}
      {groups.map((entry) => (
        <GroupCard key={entry.group} entry={entry} locale={i18n.language} />
      ))}
    </div>
  );
}

function GroupCard({ entry, locale }: { entry: IndicatorGroup; locale: string }) {
  const { t } = useTranslation();
  const { read, relative } = useFormats();
  const unit = GROUP_UNITS[entry.group];
  const title = t(`simulator.report.groups.${entry.group}`);
  const GroupIcon = ICONS[entry.group];
  const scale = barScale(entry.charted);
  const none = t('simulator.report.none');
  const shown = (value: number | null, sign = false) =>
    value === null ? none : read(unit, value, sign);
  const label = (row: IndicatorRow) => {
    const scope = row.scope === 'world' ? t('simulator.report.world') : row.scope;
    if (!row.key) return scope;
    const key =
      entry.group === 'flow'
        ? t(`economy.accounts.${row.key}`, { defaultValue: row.key })
        : entry.group === 'gini'
          ? t(`simulator.report.gini.${row.key}`, { defaultValue: row.key })
          : row.key;
    return `${scope} · ${key}`;
  };
  const sorted = (header: string, direction: SortDirection) =>
    t('app.sorted', { column: header, direction: t(`app.${direction}`) });

  return (
    <Card className="flex flex-col gap-4 lg:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SectionTitle as="h3" icon={<GroupIcon />}>
          {title}
        </SectionTitle>
        <ul aria-hidden="true" className="flex gap-4 text-xs text-foreground-secondary">
          <li className="flex items-center gap-1.5">
            <span className="size-2.5 rounded-[3px] bg-foreground-secondary" />
            {t('simulator.report.reference')}
          </li>
          <li className="flex items-center gap-1.5">
            <span className="size-2.5 rounded-[3px] bg-accent-decorative" />
            {t('simulator.report.candidate')}
          </li>
        </ul>
      </div>
      <p className="-mt-2 text-sm text-muted-foreground">
        {t(`simulator.report.hints.${entry.group}`)}
      </p>
      {entry.charted.length > 0 && (
        <div
          role="img"
          aria-label={t('simulator.report.summary', { count: entry.charted.length, group: title })}
          className="flex flex-col gap-3"
        >
          {entry.charted.map((row) => (
            <div key={row.name} className="flex flex-col gap-1">
              <p className="flex flex-wrap justify-between gap-x-3 text-xs">
                <span className="font-medium wrap-anywhere">{label(row)}</span>
                <span className="text-muted-foreground tabular-nums">
                  {shown(row.reference)} → {shown(row.candidate)}
                </span>
              </p>
              {(
                [
                  ['reference', 'bg-foreground-secondary'],
                  ['candidate', 'bg-accent-decorative'],
                ] as const
              ).map(([side, fill]) => {
                const value = row[side];
                const bar = value === null ? null : scale.bar(value);
                return (
                  <div key={side} className="relative h-2 rounded-full bg-muted">
                    <span
                      className="absolute inset-y-0 w-px bg-border"
                      style={{ left: `${scale.zero}%` }}
                    />
                    {bar && (
                      <span
                        className={`absolute inset-y-0 rounded-full ${fill}`}
                        style={{ left: `${bar.left}%`, width: `${bar.width}%` }}
                      />
                    )}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      )}
      <details className="group">
        <summary className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg text-sm font-medium text-accent">
          <Table2 aria-hidden="true" className="size-4" />
          {t('simulator.report.values', { count: entry.rows.length })}
          <ChevronRight
            aria-hidden="true"
            className="size-4 transition-transform duration-(--motion-fast) group-open:rotate-90"
          />
        </summary>
        <DataTable
          caption={title}
          rows={entry.rows}
          rowKey={(row) => row.name}
          locale={locale}
          sortAnnouncement={sorted}
          columns={[
            {
              id: 'indicator',
              header: t('simulator.report.indicator'),
              cell: label,
              sortValue: label,
            },
            ...(['reference', 'candidate'] as const).map((side) => ({
              id: side,
              header: t(`simulator.report.${side}`),
              numeric: true,
              cell: (row: IndicatorRow) => shown(row[side]),
              sortValue: (row: IndicatorRow) => row[side],
            })),
            {
              id: 'delta',
              header: t('simulator.report.delta'),
              numeric: true,
              cell: (row) => shown(row.delta, true),
              sortValue: (row) => row.delta,
            },
            {
              id: 'deltaPercent',
              header: t('simulator.report.deltaPercent'),
              numeric: true,
              cell: (row) => (row.deltaPercent === null ? none : relative(row.deltaPercent)),
              sortValue: (row) => row.deltaPercent,
            },
          ]}
        />
      </details>
    </Card>
  );
}
