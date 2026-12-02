import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/*
 * Diagnostic d'un échec du banc (#1430) : quand une garde de clôture lève, le message dit où le banc en était (graine,
 * premier jour du banc, jour de jeu, site, maison) et ce que la dernière clôture jouée a écrit, de quoi distinguer un
 * défaut du banc d'un défaut du moteur sans rejouer l'exécution. La garde elle-même n'est pas touchée.
 */

/** Variable d'environnement qui désigne le fichier où le job `balance` attend le diagnostic. */
export const DIAGNOSTIC_ENV = 'BALANCE_DIAGNOSTIC';
/** Taille maximale de l'extrait du journal de clôture, en caractères. */
export const CLOSE_EXCERPT_MAX = 2000;

/** Garde du banc levée sur un site et une maison précis. */
export class BenchGuardError extends Error {
  constructor(
    message: string,
    readonly siteId: string,
    readonly house: string,
  ) {
    super(message);
    this.name = 'BenchGuardError';
  }
}

/** Où en est le banc : mis à jour par `playWorld` à chaque clôture, lu quand une garde lève. */
export interface BenchTrace {
  seed: string;
  /** Jour de jeu du jour 0 du banc. */
  firstDay: number;
  /** Jour du banc en cours (0 avant la première clôture). */
  day: number;
  /** Résumé de la dernière clôture jouée. */
  close?: unknown;
}

export const newTrace = (seed: string): BenchTrace => ({ seed, firstDay: 0, day: 0 });

/** Extrait du journal de clôture : son JSON, coupé à `CLOSE_EXCERPT_MAX` caractères. */
export function closeExcerpt(close: unknown): string {
  if (close === undefined) return 'aucune clôture jouée';
  const text = JSON.stringify(close) ?? String(close);
  return text.length > CLOSE_EXCERPT_MAX ? `${text.slice(0, CLOSE_EXCERPT_MAX)}…` : text;
}

/** Message de diagnostic, une information par ligne, dans un ordre fixe. */
export function composeDiagnostic(trace: BenchTrace, error: unknown): string {
  const guard = error instanceof BenchGuardError ? error : undefined;
  const reason = error instanceof Error ? error.message : String(error);
  return [
    `Garde du banc levée : ${reason}`,
    `graine : ${trace.seed}`,
    `premier jour du banc : ${trace.firstDay}`,
    `jour de jeu : ${trace.firstDay + trace.day} (jour ${trace.day} du banc)`,
    `site : ${guard?.siteId ?? 'inconnu'}`,
    `maison : ${guard?.house ?? 'inconnue'}`,
    `journal de clôture : ${closeExcerpt(trace.close)}`,
  ].join('\n');
}

/**
 * Exécute `play` ; si elle lève, écrit le diagnostic dans le fichier de `BALANCE_DIAGNOSTIC` (s'il est donné) et relève
 * une erreur dont le message est le diagnostic, la cause d'origine gardée.
 */
export async function withDiagnostic<T>(
  trace: BenchTrace,
  play: () => Promise<T>,
  env: Record<string, string | undefined> = process.env,
): Promise<T> {
  try {
    return await play();
  } catch (error) {
    const message = composeDiagnostic(trace, error);
    const file = env[DIAGNOSTIC_ENV];
    if (file) {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, `${message}\n`);
    }
    throw new Error(message, { cause: error });
  }
}
