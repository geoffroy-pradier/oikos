import type { AdminSimulation } from '@oikos/contracts';
import { Badge, EmptyState, FlaskConical, PageHeader, type BadgeProps } from '@oikos/ui';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LoadError } from '../LoadError';
import { TABLE } from '../table';
import { CONTROL } from '../ui';
import { useAdmin } from '../useAdmin';

interface Versions {
  activeVersionId: string | null;
  versions: { id: string; number: number; note: string }[];
}

/** Rythme de la relecture tant qu'une simulation attend ou tourne : le moteur la joue en tâche de fond. */
export const POLL_MS = 5000;
const TONES = {
  queued: 'neutral',
  running: 'info',
  done: 'success',
  failed: 'danger',
} as const satisfies Record<AdminSimulation['state'], BadgeProps['tone']>;

/**
 * Module Simulateur (15.1, 15.2 ; #762) : liste les 50 dernières demandes de simulation avec leur état. `versionId` restreint la liste aux simulations d'une version
 * (lien des Paramètres).
 */
export function Simulator({
  accessToken,
  versionId = null,
  onVersionFilter,
}: {
  accessToken: string;
  versionId?: string | null;
  onVersionFilter?: (versionId: string | null) => void;
}) {
  const { t, i18n } = useTranslation();
  const list = useAdmin<{ simulations: AdminSimulation[] }>('simulations', accessToken);
  const versions = useAdmin<Versions>('config/versions', accessToken);
  const title = useRef<HTMLHeadingElement>(null);
  const date = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'short', timeStyle: 'short' });
  const [filter, setFilter] = useState<string | null>(versionId);
  useEffect(() => setFilter(versionId), [versionId]);
  const simulations = list.data?.simulations;
  const numbers = new Map(versions.data?.versions.map((entry) => [entry.id, entry.number]));
  const shown = simulations?.filter((row) => filter === null || row.versionId === filter);
  const active = simulations?.some((row) => row.state === 'queued' || row.state === 'running');

  const { reload } = list;
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => void reload(), POLL_MS);
    return () => clearInterval(timer);
  }, [active, reload]);

  const choose = useCallback(
    (next: string | null) => {
      setFilter(next);
      onVersionFilter?.(next);
    },
    [onVersionFilter],
  );
  const label = (row: AdminSimulation) =>
    row.versionId === null
      ? t('simulator.freeConfig')
      : numbers.has(row.versionId)
        ? t('config.version', { number: numbers.get(row.versionId) })
        : t('simulator.versionUnknown');
  const sorted = versions.data?.versions.toSorted((a, b) => b.number - a.number) ?? [];

  return (
    <>
      <PageHeader title={t('simulator.title')} titleRef={title} />
      <p className="text-sm text-muted-foreground">{t('simulator.intro')}</p>
      {!simulations && !list.error && <p>{t('app.loading')}</p>}
      {list.error && <LoadError code={list.error} onRetry={() => void list.reload()} />}
      {simulations?.length === 0 && (
        <EmptyState illustration="noEntry" headingLevel={2} title={t('simulator.empty')} />
      )}
      {simulations && simulations.length > 0 && (
        <>
          <div className="flex flex-wrap items-end justify-between gap-3">
            <p id="simulator-caption" className="text-sm text-muted-foreground" aria-live="polite">
              {t('simulator.caption', { count: shown?.length ?? 0 })}
            </p>
            <div className="flex flex-col gap-1">
              <label htmlFor="simulator-filter" className="text-sm font-medium">
                {t('simulator.filter')}
              </label>
              <select
                id="simulator-filter"
                className={`${CONTROL} min-h-11 text-sm sm:w-56`}
                value={filter ?? 'all'}
                onChange={(event) =>
                  choose(event.target.value === 'all' ? null : event.target.value)
                }
              >
                <option value="all">{t('simulator.allVersions')}</option>
                {sorted.map((entry) => (
                  <option key={entry.id} value={entry.id}>
                    {t('config.version', { number: entry.number })}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div
            className="overflow-x-auto rounded-xl border border-border-subtle bg-surface shadow-sm"
            role="region"
            aria-labelledby="simulator-caption"
            tabIndex={0}
          >
            <table aria-labelledby="simulator-caption" className={TABLE}>
              <thead>
                <tr>
                  <th scope="col">{t('simulator.candidate')}</th>
                  <th scope="col">{t('simulator.state')}</th>
                  <th scope="col">{t('simulator.days')}</th>
                  <th scope="col">{t('simulator.seed')}</th>
                  <th scope="col">{t('simulator.requestedAt')}</th>
                  <th scope="col">{t('simulator.finishedAt')}</th>
                </tr>
              </thead>
              <tbody>
                {shown?.map((row) => (
                  <tr key={row.id}>
                    <th scope="row" className="font-semibold">
                      {label(row)}
                    </th>
                    <td>
                      <Badge tone={TONES[row.state]} icon={<FlaskConical aria-hidden="true" />}>
                        {t(`simulator.states.${row.state}`)}
                      </Badge>
                      {row.error && (
                        <p className="mt-1 max-w-xs text-xs wrap-anywhere text-danger">
                          {row.error}
                        </p>
                      )}
                    </td>
                    <td>{row.days}</td>
                    <td>
                      <code className="break-all">{row.seed}</code>
                    </td>
                    <td>{date.format(new Date(row.createdAt))}</td>
                    <td>{row.finishedAt ? date.format(new Date(row.finishedAt)) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
  );
}
