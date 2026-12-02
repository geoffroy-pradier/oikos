import {
  simulationReportSchema,
  type AdminSimulation,
  type AdminSimulationReport,
} from '@oikos/contracts';
import { ArrowLeft, Badge, Button, ChartColumn, LoaderCircle } from '@oikos/ui';
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { LoadError } from '../LoadError';
import { useAdmin } from '../useAdmin';
import { SimulationReportView } from './SimulationReport';
import { SectionTitle } from './SectionTitle';

/** Rythme de la relecture tant qu'une simulation attend ou tourne : le moteur la joue en tâche de fond. */
export const POLL_MS = 5000;

/**
 * Une simulation et son rapport (15.1) : relue tant qu'elle attend ou tourne, son rapport jugé par le schéma des
 * contrats avant d'être montré (un rapport illisible est dit, jamais dessiné de travers). Le foyer va au titre.
 */
export function SimulationDetail({
  accessToken,
  id,
  candidate,
  onBack,
}: {
  accessToken: string;
  id: string;
  /** Nom de la version candidate, déjà traduit. */
  candidate: string;
  onBack: () => void;
}) {
  const { t, i18n } = useTranslation();
  const { data, error, reload } = useAdmin<AdminSimulationReport>(`simulations/${id}`, accessToken);
  const title = useRef<HTMLHeadingElement>(null);
  const date = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'short', timeStyle: 'short' });
  const state: AdminSimulation['state'] | undefined = data?.state;
  const waiting = state === 'queued' || state === 'running';
  useEffect(() => {
    title.current?.focus();
  }, []);
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => void reload(), POLL_MS);
    return () => clearInterval(timer);
  }, [waiting, reload]);
  const report = data?.report ? simulationReportSchema.safeParse(data.report) : null;

  return (
    <section aria-labelledby="simulation-title" className="flex flex-col gap-4">
      <Button
        icon={<ArrowLeft aria-hidden="true" />}
        variant="secondary"
        className="self-start"
        onClick={onBack}
      >
        {t('simulator.back')}
      </Button>
      <SectionTitle
        id="simulation-title"
        ref={title}
        tabIndex={-1}
        icon={<ChartColumn />}
        className="text-xl outline-none"
      >
        {t('simulator.reportTitle', { candidate })}
      </SectionTitle>
      {!data && !error && <p>{t('app.loading')}</p>}
      {error && <LoadError code={error} onRetry={() => void reload()} />}
      {data && (
        <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <Badge tone={waiting ? 'info' : state === 'failed' ? 'danger' : 'success'}>
            {t(`simulator.states.${data.state}`)}
          </Badge>
          {t('simulator.requestedOn', { date: date.format(new Date(data.createdAt)) })}
        </p>
      )}
      {waiting && (
        <p role="status" className="flex items-center gap-2">
          <LoaderCircle aria-hidden="true" className="size-4 animate-spin" />
          {t('simulator.waiting')}
        </p>
      )}
      {state === 'failed' && (
        <p role="alert" className="text-danger wrap-anywhere">
          {t('simulator.failed', { error: data?.error })}
        </p>
      )}
      {report?.success && <SimulationReportView report={report.data} />}
      {state === 'done' && !report?.success && <p role="alert">{t('simulator.unreadable')}</p>}
    </section>
  );
}
