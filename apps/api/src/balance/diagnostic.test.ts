import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  BenchGuardError,
  CLOSE_EXCERPT_MAX,
  closeExcerpt,
  composeDiagnostic,
  DIAGNOSTIC_ENV,
  newTrace,
  withDiagnostic,
} from './diagnostic';

/*
 * Diagnostic d'échec du banc (#1430) : le format du message, sur un échec provoqué.
 */
const guard = new BenchGuardError('Site s-42 of potier is halted', 's-42', 'potier');
const trace = {
  ...newTrace('graine-test'),
  firstDay: 20000,
  day: 7,
  close: { liturgyLevy: { leviedOboles: 12 } },
};

describe('composeDiagnostic', () => {
  it('porte la graine, le premier jour, le jour de jeu, le site, la maison et le journal de clôture', () => {
    expect(composeDiagnostic(trace, guard)).toBe(
      [
        'Garde du banc levée : Site s-42 of potier is halted',
        'graine : graine-test',
        'premier jour du banc : 20000',
        'jour de jeu : 20007 (jour 7 du banc)',
        'site : s-42',
        'maison : potier',
        'journal de clôture : {"liturgyLevy":{"leviedOboles":12}}',
      ].join('\n'),
    );
  });

  it('dit ce qui manque sans le deviner', () => {
    const text = composeDiagnostic(newTrace('g'), new Error('Day 3: 23 ticks played, 24 expected'));
    expect(text).toContain('site : inconnu');
    expect(text).toContain('maison : inconnue');
    expect(text).toContain('journal de clôture : aucune clôture jouée');
  });

  it('coupe un journal trop long', () => {
    const excerpt = closeExcerpt({ text: 'x'.repeat(CLOSE_EXCERPT_MAX * 2) });
    expect(excerpt).toHaveLength(CLOSE_EXCERPT_MAX + 1);
    expect(excerpt.endsWith('…')).toBe(true);
  });
});

describe('withDiagnostic', () => {
  it('rend le résultat quand aucune garde ne lève, sans fichier', async () => {
    expect(await withDiagnostic(trace, async () => 5, {})).toBe(5);
  });

  it('relève le diagnostic comme message et l’écrit dans le fichier demandé', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'diag-')), 'out', 'balance-diagnostic.txt');
    const failure = await withDiagnostic(
      trace,
      async () => {
        throw guard;
      },
      { [DIAGNOSTIC_ENV]: file },
    ).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toBe(composeDiagnostic(trace, guard));
    expect((failure as Error).cause).toBe(guard);
    expect(readFileSync(file, 'utf8')).toBe(`${composeDiagnostic(trace, guard)}\n`);
  });
});
