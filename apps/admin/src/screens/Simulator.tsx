import {
  ADMIN_REQUEST_SIMULATION_ERROR_CODES,
  SIMULATION_MAX_DAYS,
  SIMULATION_MAX_SEED,
  SIMULATION_MIN_DAYS,
  SIMULATION_MIN_SEED,
  type AdminSimulation,
} from '@oikos/contracts';
import {
  Badge,
  Button,
  ChartColumn,
  EmptyState,
  Field,
  FlaskConical,
  PageHeader,
  Play,
  Sheet,
  type BadgeProps,
} from '@oikos/ui';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { adminCommand } from '../api';
import { LoadError } from '../LoadError';
import { TABLE } from '../table';
import { CONTROL } from '../ui';
import { useAdmin } from '../useAdmin';
import { Notice } from './Moderation';
import { POLL_MS, SimulationDetail } from './SimulationDetail';

interface Versions {
  activeVersionId: string | null;
  versions: { id: string; number: number; note: string }[];
}

const TONES = {
  queued: 'neutral',
  running: 'info',
  done: 'success',
  failed: 'danger',
} as const satisfies Record<AdminSimulation['state'], BadgeProps['tone']>;

/**
 * Module Simulateur (15.1, 15.2 ; #762) : lance une simulation d'une version enregistrée de la configuration, en feuille,
 * et liste les 50 dernières demandes avec leur état. `versionId` restreint la liste aux simulations d'une version
 * (lien des Paramètres). L'API juge la candidate ; l'écran ne fait que proposer et dire le refus.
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
  /** Simulation dont le rapport est ouvert, et celle dont le bouton reprend le foyer au retour. */
  const [opened, setOpened] = useState<string | null>(null);
  const [returnTo, setReturnTo] = useState<string | null>(null);
  useEffect(() => {
    if (returnTo && opened === null)
      document.getElementById(`simulation-open-${returnTo}`)?.focus();
  }, [returnTo, opened]);
  const [launching, setLaunching] = useState(false);
  /** Lancement refusé : « Lancer », inactif pendant l'envoi, reprend le foyer, que le clavier ne perde pas. */
  const [refused, setRefused] = useState(0);
  useEffect(() => {
    if (refused > 0) document.getElementById('simulator-run')?.focus();
  }, [refused]);
  const [version, setVersion] = useState('');
  const [days, setDays] = useState(String(SIMULATION_MAX_DAYS));
  const [seed, setSeed] = useState('');
  const [invalid, setInvalid] = useState<{ days?: boolean; seed?: boolean }>({});
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  // Intention en attente de réponse : le même lancement renvoyé après une panne réutilise sa clé.
  const pending = useRef<{ intent: string; key: string } | null>(null);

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
  function open() {
    setVersion(filter ?? versions.data?.activeVersionId ?? versions.data?.versions[0]?.id ?? '');
    setInvalid({});
    setNotice(null);
    setLaunching(true);
  }

  async function launch(event: FormEvent) {
    event.preventDefault();
    const count = Number(days);
    const text = seed.trim();
    const problems = {
      days: !Number.isInteger(count) || count < SIMULATION_MIN_DAYS || count > SIMULATION_MAX_DAYS,
      seed: text !== '' && (text.length < SIMULATION_MIN_SEED || text.length > SIMULATION_MAX_SEED),
    };
    setInvalid(problems);
    if (problems.days) return document.getElementById('simulator-days')?.focus();
    if (problems.seed) return document.getElementById('simulator-seed')?.focus();
    if (!version) return document.getElementById('simulator-version')?.focus();
    const input = {
      candidate: { versionId: version },
      days: count,
      ...(text ? { seed: text } : {}),
    };
    setBusy(true);
    setNotice(null);
    const intent = JSON.stringify(input);
    try {
      if (pending.current?.intent !== intent)
        pending.current = { intent, key: crypto.randomUUID() };
      const reply = await adminCommand<{ unsimulated: string[] }>(
        'admin.requestSimulation',
        input,
        accessToken,
        pending.current.key,
      );
      // Sans réponse de l'API (`INTERNAL`), l'intention reste en attente : son issue est inconnue.
      if (reply.ok || reply.code !== 'INTERNAL') pending.current = null;
      if (reply.ok) {
        setLaunching(false);
        await reload();
        setNotice({
          kind: 'status',
          text: t('simulator.requested', { count: reply.data.unsimulated.length }),
        });
        title.current?.focus();
        return;
      }
      const known = (ADMIN_REQUEST_SIMULATION_ERROR_CODES as readonly string[]).includes(
        reply.code,
      );
      setRefused((count) => count + 1);
      setNotice({
        kind: 'alert',
        text: t(known ? `simulator.errors.${reply.code}` : 'simulator.errors.INTERNAL', {
          fields: reply.fields?.join(' ; '),
        }),
      });
    } catch {
      setRefused((count) => count + 1);
      setNotice({ kind: 'alert', text: t('simulator.errors.INTERNAL') });
    } finally {
      setBusy(false);
    }
  }

  const label = (row: Pick<AdminSimulation, 'versionId'>) =>
    row.versionId === null
      ? t('simulator.freeConfig')
      : numbers.has(row.versionId)
        ? t('config.version', { number: numbers.get(row.versionId) })
        : t('simulator.versionUnknown');
  const sorted = versions.data?.versions.toSorted((a, b) => b.number - a.number) ?? [];

  if (opened !== null)
    return (
      <>
        <PageHeader title={t('simulator.title')} titleRef={title} />
        <SimulationDetail
          accessToken={accessToken}
          id={opened}
          candidate={label(simulations?.find((row) => row.id === opened) ?? { versionId: null })}
          onBack={() => {
            setReturnTo(opened);
            setOpened(null);
          }}
        />
      </>
    );

  return (
    <>
      <PageHeader
        title={t('simulator.title')}
        titleRef={title}
        action={
          <Button
            icon={<Play aria-hidden="true" />}
            aria-haspopup="dialog"
            disabled={sorted.length === 0}
            onClick={open}
          >
            {t('simulator.launch')}
          </Button>
        }
      />
      <p className="text-sm text-muted-foreground">{t('simulator.intro')}</p>
      {/* Toujours présent : un lecteur d'écran annonce le résultat dès qu'il apparaît. */}
      <Notice notice={launching ? null : notice} />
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
                  <th scope="col">{t('simulator.report.title')}</th>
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
                    <td>
                      {row.state === 'done' && (
                        <Button
                          id={`simulation-open-${row.id}`}
                          icon={<ChartColumn aria-hidden="true" />}
                          variant="secondary"
                          onClick={() => setOpened(row.id)}
                        >
                          {t('simulator.open', { candidate: label(row) })}
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      <Sheet
        open={launching}
        // Commande en vol : ni Échap ni le voile ne referment la feuille (doc de `Sheet`).
        onClose={() => !busy && setLaunching(false)}
        closeDisabled={busy}
        closeLabel={t('simulator.close')}
        title={t('simulator.launchTitle')}
      >
        <form noValidate onSubmit={(event) => void launch(event)} className="flex flex-col gap-3">
          <Notice notice={notice} />
          <label htmlFor="simulator-version" className="font-medium">
            {t('simulator.candidate')}
          </label>
          <select
            id="simulator-version"
            className={CONTROL}
            value={version}
            onChange={(event) => setVersion(event.target.value)}
          >
            {sorted.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {t('config.version', { number: entry.number })}
                {entry.id === versions.data?.activeVersionId ? ` (${t('config.active')})` : ''}
              </option>
            ))}
          </select>
          <Field
            id="simulator-days"
            label={t('simulator.daysLabel')}
            hint={t('simulator.daysHint', { min: SIMULATION_MIN_DAYS, max: SIMULATION_MAX_DAYS })}
            error={
              invalid.days
                ? t('simulator.daysInvalid', { min: SIMULATION_MIN_DAYS, max: SIMULATION_MAX_DAYS })
                : undefined
            }
            type="number"
            inputMode="numeric"
            min={SIMULATION_MIN_DAYS}
            max={SIMULATION_MAX_DAYS}
            value={days}
            onChange={(event) => setDays(event.target.value)}
          />
          <Field
            id="simulator-seed"
            label={t('simulator.seedLabel')}
            hint={t('simulator.seedHint', { min: SIMULATION_MIN_SEED, max: SIMULATION_MAX_SEED })}
            error={
              invalid.seed
                ? t('simulator.seedInvalid', { min: SIMULATION_MIN_SEED, max: SIMULATION_MAX_SEED })
                : undefined
            }
            className="font-mono"
            autoComplete="off"
            spellCheck={false}
            value={seed}
            onChange={(event) => setSeed(event.target.value)}
          />
          <Button
            icon={<Play aria-hidden="true" />}
            id="simulator-run"
            type="submit"
            className="self-end"
            disabled={busy}
          >
            {t('simulator.run')}
          </Button>
        </form>
      </Sheet>
    </>
  );
}
