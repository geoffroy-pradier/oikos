import { houseNameSchema } from '@oikos/contracts';
import { createRng } from '@oikos/sim';
import { describe, expect, it } from 'vitest';
import { ACTIONS, lettersOf, pickAction, play, type SimulatedPlayer } from './player';
import { renderSummary, type LoadReport } from './report';
import { LOAD_THRESHOLDS } from './thresholds';

describe('joueur simulé', () => {
  const player = (): SimulatedPlayer => ({
    user: '00000000-0000-4000-8000-00000000abcd',
    houseId: 'h',
    cityId: 'c',
    electionId: 'e',
    rng: createRng('test'),
    openOrders: [],
  });
  it('tire les trois familles de commandes, selon leurs poids', () => {
    const rng = createRng('poids');
    const names = new Set(Array.from({ length: 300 }, () => pickAction(rng).command));
    expect(names).toEqual(new Set(ACTIONS.map((action) => action.command)));
    expect(names).toContain('market.placeOrder');
    expect(names).toContain('house.rename');
    expect(names).toContain('city.castVote');
  });
  it('compte les issues, retient les ordres ouverts et classe une exception en erreur', async () => {
    const p = player();
    let calls = 0;
    const send = async () => {
      calls += 1;
      if (calls === 3) throw new Error('réseau');
      return calls === 1
        ? { status: 200, body: { ok: true, data: { orderId: 'o1', status: 'open' } } }
        : { status: 409, body: { ok: false, error: { code: 'INSUFFICIENT_STOCK' } } };
    };
    const slept: number[] = [];
    const samples = await play(p, 40, send, 5, undefined, async (ms) => void slept.push(ms));
    expect(samples.length).toBeGreaterThanOrEqual(3);
    expect(samples.map((s) => s.outcome).slice(0, 3)).toEqual(['ok', 'refusal', 'error']);
    expect(slept.length).toBe(40);
    expect(Math.max(...slept)).toBeLessThanOrEqual(10);
  });
  it('transcrit en lettres des noms de maison valides', () => {
    expect(houseNameSchema.safeParse(`Charge ${lettersOf('0123456789abcdef-01')}`).success).toBe(
      false,
    );
    expect(houseNameSchema.safeParse(`Charge ${lettersOf('0123456789ab')}`).success).toBe(true);
    expect(
      houseNameSchema.safeParse(`Maison ${lettersOf('01234567')} ${lettersOf('1f')}`).success,
    ).toBe(true);
  });
});

describe('résumé', () => {
  const report = (p95: number, breachesOf: string[] = []): LoadReport => {
    const overall = {
      count: 10,
      ok: 9,
      refusals: 1,
      errors: 0,
      p50: 5,
      p95,
      p99: p95 + 10,
      max: p95 + 20,
    };
    return {
      startedAt: '2026-12-03T00:00:00.000Z',
      profile: { players: 2, rounds: 5, thinkMs: 0 },
      durationMs: 2000,
      throughput: 5,
      overall,
      byCommand: { 'market.placeOrder': overall },
      ledger: { accountMismatches: 0, unbalancedEntries: 0, balanceSum: 0, inventoryMismatches: 0 },
      thresholds: LOAD_THRESHOLDS,
      breaches: breachesOf,
    };
  };
  it('compare au passage précédent', () => {
    const text = renderSummary(report(120), report(100));
    expect(text).toContain('réussi');
    expect(text).toContain('| `market.placeOrder` | 10 | 1 | 0 | 120 | +20 | 130 | +20 |');
  });
  it('signale l’absence de passage précédent et les seuils dépassés', () => {
    const text = renderSummary(report(900, ['p95 900 ms > 750 ms']));
    expect(text).toContain('Aucun passage précédent');
    expect(text).toContain('échec');
    expect(text).toContain('Seuil dépassé : p95 900 ms > 750 ms');
    expect(text).toContain('| — |');
  });
});
