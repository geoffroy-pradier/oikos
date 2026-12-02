import { describe, expect, it, vi } from 'vitest';

// Export des comptes (#752) : fichier CSV entier et sûr, lu page par page, jamais tronqué.
const pages = vi.hoisted(() => ({ byView: {} as Record<string, unknown[][]>, failing: '' }));
vi.mock('./supabase', () => ({
  supabase: {
    from: (view: string) => {
      const query = {
        select: () => query,
        eq: () => query,
        order: () => query,
        range: (from: number) =>
          Promise.resolve(
            view === pages.failing
              ? { data: null, error: { message: 'down' } }
              : { data: pages.byView[view]?.[from / 500] ?? [], error: null },
          ),
      };
      return query;
    },
  },
}));
const { accountsCsv, readAccountsExport } = await import('./accounts-export');

const entry = (n: number) => ({
  entry_id: `e${n}`,
  created_at: '2026-12-02T10:00:00+00:00',
  game_day: 20789,
  kind: 'market.trade',
  account: 'treasury',
  nature: null,
  amount: -n,
});
const flow = { game_day: 20789, account: 'treasury', nature: 'sales', amount: 120 };
const income = {
  game_day: 20789,
  ...{ sales: 120, purchases: -20, taxes: -5, upkeep: -15, operating_result: 80 },
  ...{ acquisitions: 0, grants: 0, other: 0, non_operating: 0, cash_change: 80, escrow_change: 0 },
};

describe('export des comptes en CSV (#752)', () => {
  it('trois parties sous leur titre et leurs en-têtes, montants en oboles entières', () => {
    const csv = accountsCsv(
      { entries: [entry(30)], flows: [flow], income: [income] },
      (key) => key,
    );
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv.slice(1).split('\r\n')).toEqual([
      'accounts.export.entries',
      'accounts.export.columns.entry_id,accounts.export.columns.created_at,accounts.flows.columns.day,' +
        'accounts.export.columns.kind,accounts.export.columns.account,accounts.export.columns.nature,' +
        'accounts.export.columns.amount',
      'e30,2026-12-02T10:00:00+00:00,20789,market.trade,treasury,,-30',
      '',
      'accounts.export.flows',
      expect.stringMatching(/^accounts\.flows\.columns\.day,/),
      '20789,treasury,sales,120',
      '',
      'accounts.export.income',
      expect.stringMatching(/^accounts\.flows\.columns\.day,accounts\.income\.sales,/),
      '20789,120,-20,-5,-15,80,0,0,0,0,80,0',
      '',
    ]);
  });

  it('cite les virgules, guillemets et sauts de ligne ; neutralise un texte qui ouvrirait une formule', () => {
    const odd = { ...entry(1), kind: '=HYPERLINK("x")', nature: 'a,b', account: 'l1\nl2' };
    const line = accountsCsv({ entries: [odd], flows: [], income: [] }, () => 'T').split('\r\n')[2];
    expect(line).toBe('e1,2026-12-02T10:00:00+00:00,20789,"\'=HYPERLINK(""x"")","l1\nl2","a,b",-1');
  });

  it('lit toutes les pages, et rend null si une page échoue ou est illisible', async () => {
    const many = Array.from({ length: 501 }, (_, n) => entry(n));
    pages.byView = {
      my_ledger_export: [many.slice(0, 500), many.slice(500)],
      my_cash_flows: [[flow]],
    };
    pages.failing = '';
    const read = await readAccountsExport('h1');
    expect(read?.entries).toHaveLength(501);
    expect(read?.flows).toEqual([flow]);
    expect(read?.income).toEqual([]);
    pages.failing = 'my_income_statement';
    expect(await readAccountsExport('h1')).toBeNull();
    pages.failing = '';
    pages.byView = { my_cash_flows: [[{ ...flow, amount: 1.5 }]] };
    expect(await readAccountsExport('h1')).toBeNull();
  });
});
