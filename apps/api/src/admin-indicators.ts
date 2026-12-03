import type { GameConfig } from '@oikos/config';
import type { AdminIndicators } from '@oikos/contracts';
import type { Db } from '@oikos/db';
import { sql } from 'kysely';

type Row = AdminIndicators['indicators'][number];
type Measure = { indicator: string; days: number; numerator: string; denominator: string };

/** Rapport entier, arrondi à l'unité la plus proche, sans passer par un flottant avant la division. */
const ratio = (n: number, d: number, scale: number) => Math.floor((n * scale * 2 + d) / (d * 2));

/**
 * Une mesure et sa cible : `min`, tenue à valeur égale ; `max`, tenue seulement en deçà (« moins de »). La comparaison
 * se fait sur les entiers, sans arrondi. Sans joueur à compter, la mesure est inconnue : ni tenue ni manquée.
 */
export function judge(
  row: Pick<Row, 'bound' | 'target'>,
  n: number,
  d: number,
  scale: number,
): Row['status'] {
  if (d === 0) return 'unknown';
  const [reached, wanted] = [n * scale, row.target * d];
  return (row.bound === 'min' ? reached >= wanted : reached < wanted) ? 'met' : 'missed';
}

/**
 * Indicateurs de réussite (spécification 18) : les mesures de `game.launch_indicators`, comparées aux cibles de la
 * configuration. Lecture seule. Les sessions n'ont aucune source en base : l'indicateur est dit non mesuré, sans valeur.
 */
export async function readIndicators(
  db: Db,
  config: Readonly<GameConfig>,
  at?: Date,
): Promise<AdminIndicators> {
  const { indicators: cfg } = config;
  const days = cfg.retention.map((entry) => entry.days);
  // L'instant est celui de la base, qui date les écritures, sauf s'il est donné (tests).
  const now =
    at ?? (await sql<{ now: Date }>`select now() as now`.execute(db)).rows[0]?.now ?? new Date();
  const { rows } = await sql<Measure>`
    select indicator, days, numerator::text, denominator::text
    from game.launch_indicators(${now}, ${cfg.windowDays}, ${cfg.costWindowDays}, ${days}::integer[])`.execute(
    db,
  );
  const find = (indicator: string, delay?: number) => {
    const row = rows.find(
      (r) => r.indicator === indicator && (delay === undefined || r.days === delay),
    );
    return { n: Number(row?.numerator ?? 0), d: Number(row?.denominator ?? 0) };
  };
  const share = (id: Row['id'], indicator: string, target: number, delay?: number): Row => {
    const { n, d } = find(indicator, delay);
    const row = { id, days: delay ?? null, unit: 'share', bound: 'min', target } as const;
    return {
      ...row,
      numerator: n,
      denominator: d,
      value: d === 0 ? null : ratio(n, d, 10_000),
      status: judge(row, n, d, 10_000),
    };
  };
  const cost = find('ai_cost');
  const costRow = { bound: 'max', target: cfg.aiCostMaxMicroEuros } as const;
  return {
    measuredAt: now.toISOString(),
    windowDays: cfg.windowDays,
    costWindowDays: cfg.costWindowDays,
    indicators: [
      ...cfg.retention.map((entry) => share('retention', 'retention', entry.minBps, entry.days)),
      {
        id: 'sessions',
        days: null,
        unit: 'perDay',
        numerator: null,
        denominator: null,
        value: null,
        target: cfg.sessionsPerActivePlayerPerDayMin,
        bound: 'min',
        status: 'unmeasured',
      },
      share('votedOrWrote', 'voted_or_wrote', cfg.votedOrWroteMinBps),
      share('contract', 'contract', cfg.contractMinBps),
      share('paying', 'paying', cfg.payingMinBps),
      {
        id: 'aiCost',
        days: null,
        unit: 'cost',
        numerator: cost.n,
        denominator: cost.d,
        value: cost.d === 0 ? null : ratio(cost.n, cost.d, 1),
        ...costRow,
        status: judge(costRow, cost.n, cost.d, 1),
      },
    ],
  };
}
