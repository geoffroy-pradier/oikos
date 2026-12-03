import type { LedgerAudit } from './ledger';
import type { Summary } from './stats';
import type { LoadProfile, LoadThresholds } from './thresholds';

/** Rapport d'un passage du banc, écrit en JSON et gardé comme artefact du job `load`. */
export interface LoadReport {
  startedAt: string;
  profile: LoadProfile;
  durationMs: number;
  /** Commandes par seconde, sur toute la durée du banc. */
  throughput: number;
  overall: Summary;
  byCommand: Record<string, Summary>;
  ledger: LedgerAudit;
  thresholds: LoadThresholds;
  /** Un texte par seuil dépassé ; vide si le banc est réussi. */
  breaches: string[];
}

const signed = (value: number) => (value > 0 ? `+${value}` : `${value}`);
const delta = (current: number, previous?: number) =>
  previous === undefined ? '—' : signed(Math.round((current - previous) * 10) / 10);

/** Résumé Markdown du passage, comparé au précédent s'il existe (colonnes « Δ » : courant moins précédent). */
export function renderSummary(current: LoadReport, previous?: LoadReport): string {
  const lines = [
    `## Banc de charge de l'API : ${current.breaches.length === 0 ? 'réussi' : 'échec'}`,
    '',
    `${current.profile.players} joueurs, ${current.profile.rounds} tours chacun (pause moyenne ${current.profile.thinkMs} ms), ${current.overall.count} commandes en ${Math.round(current.durationMs / 100) / 10} s (${current.throughput} commandes/s).`,
    previous
      ? `Comparé au passage du ${previous.startedAt}.`
      : 'Aucun passage précédent à comparer.',
    '',
    '| Commande | Nombre | Refus | Erreurs | p95 (ms) | Δ p95 | p99 (ms) | Δ p99 |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
  ];
  const row = (name: string, now: Summary, before?: Summary) =>
    `| ${name} | ${now.count} | ${now.refusals} | ${now.errors} | ${now.p95} | ${delta(now.p95, before?.p95)} | ${now.p99} | ${delta(now.p99, before?.p99)} |`;
  for (const [name, summary] of Object.entries(current.byCommand))
    lines.push(row(`\`${name}\``, summary, previous?.byCommand[name]));
  lines.push(row('**Toutes**', current.overall, previous?.overall));
  lines.push(
    '',
    `Seuils : p95 ${current.thresholds.p95Ms} ms, p99 ${current.thresholds.p99Ms} ms, taux d'erreur ${current.thresholds.maxErrorRate}, part de réussites ${current.thresholds.minOkRate} au moins.`,
    `Grand livre : ${current.ledger.accountMismatches} compte(s) écarté(s), ${current.ledger.unbalancedEntries} écriture(s) déséquilibrée(s), somme des soldes ${current.ledger.balanceSum}, ${current.ledger.inventoryMismatches} stock(s) écarté(s).`,
  );
  for (const breach of current.breaches) lines.push('', `- Seuil dépassé : ${breach}`);
  return `${lines.join('\n')}\n`;
}
