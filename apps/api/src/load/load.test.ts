import { describe, expect, it } from 'vitest';
import { ledgerBreaches } from './ledger';
import { breaches, classify, percentile, summarize, type Sample } from './stats';
import { DEFAULT_PROFILE, LOAD_THRESHOLDS, profileFromEnv } from './thresholds';

describe('classify', () => {
  it('distingue réussite, refus métier et erreur technique', () => {
    expect(classify(200, undefined)).toBe('ok');
    expect(classify(409, 'INSUFFICIENT_STOCK')).toBe('refusal');
    expect(classify(404, 'ORDER_NOT_FOUND')).toBe('refusal');
    expect(classify(500, 'INTERNAL')).toBe('error');
    expect(classify(400, 'VALIDATION_FAILED')).toBe('error');
    expect(classify(429, 'RATE_LIMITED')).toBe('error');
    expect(classify(404, 'COMMAND_NOT_FOUND')).toBe('error');
    expect(classify(502, 'BAD_GATEWAY')).toBe('error');
  });
});

describe('percentile', () => {
  const sorted = Array.from({ length: 100 }, (_, i) => i + 1);
  it('prend le rang le plus proche', () => {
    expect(percentile(sorted, 50)).toBe(50);
    expect(percentile(sorted, 95)).toBe(95);
    expect(percentile(sorted, 99)).toBe(99);
    expect(percentile(sorted, 100)).toBe(100);
    expect(percentile([7], 99)).toBe(7);
    expect(percentile([], 95)).toBe(0);
  });
});

describe('seuils', () => {
  const sample = (ms: number, outcome: Sample['outcome'] = 'ok'): Sample => ({
    command: 'market.placeOrder',
    ms,
    outcome,
  });
  const thresholds = { p95Ms: 100, p99Ms: 200, maxErrorRate: 0, minOkRate: 0.5 };
  it('accepte un banc dans ses bornes, refus métier compris', () => {
    const samples = [...Array.from({ length: 99 }, () => sample(50)), sample(150, 'refusal')];
    expect(breaches(summarize(samples), thresholds)).toEqual([]);
  });
  it('relève un p95 et un p99 trop hauts', () => {
    const samples = Array.from({ length: 100 }, (_, i) => sample(i < 90 ? 10 : 300));
    expect(breaches(summarize(samples), thresholds)).toEqual([
      'p95 300 ms > 100 ms',
      'p99 300 ms > 200 ms',
    ]);
  });
  it('refuse une seule erreur technique, et un banc vide', () => {
    const one = summarize([...Array.from({ length: 99 }, () => sample(5)), sample(5, 'error')]);
    expect(breaches(one, thresholds)).toHaveLength(1);
    expect(breaches(summarize([]), thresholds)).toEqual(['aucune commande jouée']);
  });
  it('refuse un banc où les refus métier dominent : il ne mesurerait que des refus rapides', () => {
    const mostlyRefused = [
      ...Array.from({ length: 49 }, () => sample(5)),
      ...Array.from({ length: 51 }, () => sample(5, 'refusal')),
    ];
    expect(breaches(summarize(mostlyRefused), thresholds)).toEqual([
      '49 réussites sur 100 commandes (part 0.49 < 0.5)',
    ]);
  });
  it('garde des seuils écrits à la main, cohérents', () => {
    expect(LOAD_THRESHOLDS.p99Ms).toBeGreaterThan(LOAD_THRESHOLDS.p95Ms);
    expect(LOAD_THRESHOLDS.maxErrorRate).toBe(0);
  });
});

describe('grand livre', () => {
  it('ne relève rien quand tout est à zéro, et nomme chaque écart', () => {
    const zero = {
      accountMismatches: 0,
      unbalancedEntries: 0,
      balanceSum: 0,
      inventoryMismatches: 0,
    };
    expect(ledgerBreaches(zero)).toEqual([]);
    expect(ledgerBreaches({ ...zero, accountMismatches: 2, balanceSum: -5 })).toEqual([
      '2 comptes dont le solde diffère de leurs lignes',
      '-5 oboles de somme des soldes',
    ]);
  });
});

describe('profil', () => {
  it('lit les variables, avec repli et refus des valeurs invalides', () => {
    expect(profileFromEnv({})).toEqual(DEFAULT_PROFILE);
    expect(profileFromEnv({ LOAD_PLAYERS: '5', LOAD_ROUNDS: '3', LOAD_THINK_MS: '0' })).toEqual({
      players: 5,
      rounds: 3,
      thinkMs: 0,
    });
    expect(() => profileFromEnv({ LOAD_PLAYERS: '0' })).toThrow('LOAD_PLAYERS');
    expect(() => profileFromEnv({ LOAD_ROUNDS: 'abc' })).toThrow('LOAD_ROUNDS');
  });
});
