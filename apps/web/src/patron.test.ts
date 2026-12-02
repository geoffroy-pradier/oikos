import { describe, expect, it, vi } from 'vitest';

vi.mock('./data', () => ({ useRows: () => ({ rows: null }) }));
const { patronActive } = await import('./patron');

// Droit Mécène vu par l'écran (#752) : seule une période en cours compte, fin exclue.
const at = (iso: string) => Date.parse(iso);
const period = (starts_at: string, ends_at: string | null) => ({ starts_at, ends_at });

describe('patronActive (#752)', () => {
  const rows = [period('2026-12-01T00:00:00Z', '2026-12-31T00:00:00Z')];
  it('vrai du début à la fin exclue, faux avant et après', () => {
    expect(patronActive(rows, at('2026-12-01T00:00:00Z'))).toBe(true);
    expect(patronActive(rows, at('2026-12-30T23:59:59Z'))).toBe(true);
    expect(patronActive(rows, at('2026-12-31T00:00:00Z'))).toBe(false);
    expect(patronActive(rows, at('2026-11-30T23:59:59Z'))).toBe(false);
  });

  it('une période sans fin, ou la suivante qui commence, comptent ; aucune ligne ou une ligne illisible, non', () => {
    expect(patronActive([period('2026-12-01T00:00:00Z', null)], at('2030-01-01T00:00:00Z'))).toBe(
      true,
    );
    const next = [...rows, period('2026-12-31T00:00:00Z', '2027-01-30T00:00:00Z')];
    expect(patronActive(next, at('2026-12-31T00:00:00Z'))).toBe(true);
    expect(patronActive([], at('2026-12-02T00:00:00Z'))).toBe(false);
    expect(patronActive([{ starts_at: 'hier', ends_at: null }], at('2026-12-02T00:00:00Z'))).toBe(
      false,
    );
    expect(patronActive(null, at('2026-12-02T00:00:00Z'))).toBe(false);
  });
});
