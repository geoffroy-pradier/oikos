import type { SimulationIndicatorGroup, SimulationReport } from '@oikos/contracts';
import {
  Card,
  Coins,
  Percent,
  Scale,
  ShieldCheck,
  type Icon,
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
  const formats = {
    count: new Intl.NumberFormat(i18n.language),
    percent: new Intl.NumberFormat(i18n.language, { style: 'percent', maximumFractionDigits: 2 }),
    ratio: new Intl.NumberFormat(i18n.language, {
      minimumFractionDigits: 3,
      maximumFractionDigits: 3,
    }),
  };
  return {
    read: (unit: IndicatorUnit, value: number) =>
      formats[unit].format(unit === 'count' ? value : value / 10_000),
  };
}

/**
 * Rapport d'une simulation terminée (15.1) : pour chaque groupe d'indicateurs, un graphique qui met la référence et
 * la candidate côte à côte. Le dessin est décoratif pour un lecteur d'écran : il lit le résumé.
 */
export function SimulationReportView({ report }: { report: SimulationReport }) {
  const { t } = useTranslation();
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
        <GroupCard key={entry.group} entry={entry} />
      ))}
    </div>
  );
}

function GroupCard({ entry }: { entry: IndicatorGroup }) {
  const { t } = useTranslation();
  const { read } = useFormats();
  const unit = GROUP_UNITS[entry.group];
  const title = t(`simulator.report.groups.${entry.group}`);
  const GroupIcon = ICONS[entry.group];
  const scale = barScale(entry.charted);
  const shown = (value: number | null) =>
    value === null ? t('simulator.report.none') : read(unit, value);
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
    </Card>
  );
}
