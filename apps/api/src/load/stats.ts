import type { LoadThresholds } from './thresholds';

/** Codes d'erreur qui ne sont pas un refus métier : la commande n'a pas été jouée, ou a échoué. */
const TECHNICAL_CODES: ReadonlySet<string> = new Set([
  'UNAUTHENTICATED',
  'VALIDATION_FAILED',
  'IDEMPOTENCY_KEY_REQUIRED',
  'COMMAND_NOT_FOUND',
  'RATE_LIMITED',
  'FORBIDDEN',
  'INTERNAL',
]);

export type Outcome = 'ok' | 'refusal' | 'error';

/** Issue d'une réponse de l'API : réussie, refus métier (code propre à la commande), ou erreur technique. */
export function classify(status: number, code: string | undefined): Outcome {
  if (status === 200 && code === undefined) return 'ok';
  if (code !== undefined && !TECHNICAL_CODES.has(code) && status >= 400 && status < 500)
    return 'refusal';
  return 'error';
}

export interface Sample {
  command: string;
  ms: number;
  outcome: Outcome;
}

export interface Summary {
  count: number;
  ok: number;
  refusals: number;
  errors: number;
  p50: number;
  p95: number;
  p99: number;
  max: number;
}

/** Centile par rang le plus proche (`p` entre 0 et 100) ; 0 pour une liste vide. */
export function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0;
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.min(sorted.length, Math.max(1, rank)) - 1] ?? 0;
}

const round1 = (value: number) => Math.round(value * 10) / 10;

export function summarize(samples: readonly Sample[]): Summary {
  const times = samples.map((sample) => sample.ms).sort((a, b) => a - b);
  const countOf = (outcome: Outcome) => samples.filter((s) => s.outcome === outcome).length;
  return {
    count: samples.length,
    ok: countOf('ok'),
    refusals: countOf('refusal'),
    errors: countOf('error'),
    p50: round1(percentile(times, 50)),
    p95: round1(percentile(times, 95)),
    p99: round1(percentile(times, 99)),
    max: round1(times.at(-1) ?? 0),
  };
}

export function summarizeByCommand(samples: readonly Sample[]): Record<string, Summary> {
  const names = [...new Set(samples.map((sample) => sample.command))].sort();
  return Object.fromEntries(
    names.map((name) => [name, summarize(samples.filter((s) => s.command === name))]),
  );
}

/** Écarts à un seuil : liste vide si le banc est dans ses bornes. Un banc sans commande échoue aussi. */
export function breaches(overall: Summary, thresholds: LoadThresholds): string[] {
  const found: string[] = [];
  if (overall.count === 0) found.push('aucune commande jouée');
  if (overall.p95 > thresholds.p95Ms) found.push(`p95 ${overall.p95} ms > ${thresholds.p95Ms} ms`);
  if (overall.p99 > thresholds.p99Ms) found.push(`p99 ${overall.p99} ms > ${thresholds.p99Ms} ms`);
  const rate = overall.count === 0 ? 0 : overall.errors / overall.count;
  if (rate > thresholds.maxErrorRate)
    found.push(
      `${overall.errors} erreurs sur ${overall.count} commandes (taux ${rate} > ${thresholds.maxErrorRate})`,
    );
  if (overall.count > 0 && overall.ok / overall.count < thresholds.minOkRate)
    found.push(
      `${overall.ok} réussites sur ${overall.count} commandes (part ${overall.ok / overall.count} < ${thresholds.minOkRate})`,
    );
  return found;
}
