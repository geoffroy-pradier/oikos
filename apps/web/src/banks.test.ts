import { describe, expect, it } from 'vitest';
import { parseBanks, parseDeposits } from './banks';

const bank = (extra = {}) => ({
  id: 'b1',
  city_id: 'c1',
  house_id: 'h2',
  name: 'Trapeza',
  deposit_rate_bps: 300,
  loan_rate_bps: 900,
  ...extra,
});

describe('lectures des banques (#733)', () => {
  it('lit les banques triées par nom, et refuse une ligne illisible', () => {
    expect(parseBanks([bank({ id: 'b2', name: 'Zeta' }), bank()])?.map((b) => b.name)).toEqual([
      'Trapeza',
      'Zeta',
    ]);
    expect(parseBanks([bank({ deposit_rate_bps: 'x' })])).toBeNull();
    expect(parseBanks([bank({ deposit_rate_bps: -1 })])).toBeNull();
  });

  it('range les dépôts par banque', () => {
    expect(parseDeposits([{ id: 'd1', bank_id: 'b1', balance: 12 }])?.get('b1')).toBe(12);
    expect(parseDeposits([{ id: 'd1', bank_id: 'b1', balance: 1.5 }])).toBeNull();
  });
});
