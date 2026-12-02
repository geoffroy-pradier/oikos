// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';

// Export des comptes (#752) : fichier CSV entier et sûr, lu page par page, jamais tronqué.
const pages = vi.hoisted(() => ({
  byView: {} as Record<string, unknown[][]>,
  failing: '',
  orders: {} as Record<string, string[]>,
}));
vi.mock('./supabase', () => ({
  supabase: {
    from: (view: string) => {
      const query = {
        select: () => query,
        eq: () => query,
        order: (column: string) => {
          (pages.orders[view] ??= []).push(column);
          return query;
        },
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
const { accountsCsv, readAccountsExport, REVOKE_DELAY_MS, saveFile } =
  await import('./accounts-export');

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
    pages.orders = {};
    const read = await readAccountsExport('h1');
    expect(read?.entries).toHaveLength(501);
    // Ordre total de chaque vue, répété à chaque page : aucune ligne doublée ni perdue d'une page à l'autre.
    expect(pages.orders['my_ledger_export']).toEqual(
      Array.from({ length: 2 }, () => ['created_at', 'entry_id', 'line_id']).flat(),
    );
    expect(pages.orders['my_cash_flows']).toEqual(['game_day', 'account', 'nature']);
    expect(pages.orders['my_income_statement']).toEqual(['game_day']);
    expect(read?.flows).toEqual([flow]);
    expect(read?.income).toEqual([]);
    pages.failing = 'my_income_statement';
    expect(await readAccountsExport('h1')).toBeNull();
    pages.failing = '';
    pages.byView = { my_cash_flows: [[{ ...flow, amount: 1.5 }]] };
    expect(await readAccountsExport('h1')).toBeNull();
  });

  it('remet le fichier, puis ne libère son adresse qu’après un délai', () => {
    vi.useFakeTimers();
    const revoke = vi.fn();
    vi.stubGlobal('URL', { createObjectURL: () => 'blob:export', revokeObjectURL: revoke });
    const clicked: string[] = [];
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      clicked.push(this.download);
    });
    saveFile('comptes.csv', 'csv');
    expect(clicked).toEqual(['comptes.csv']);
    expect(document.querySelector('a')).toBeNull();
    vi.advanceTimersByTime(REVOKE_DELAY_MS - 1);
    expect(revoke).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(revoke).toHaveBeenCalledWith('blob:export');
    click.mockRestore();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });
});
