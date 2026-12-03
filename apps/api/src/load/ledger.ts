import type { Db } from '@oikos/db';
import { sql } from 'kysely';

/**
 * Contrôle du grand livre après la charge : « aucune écriture hors des journaux » (#1481). Les soldes et les stocks ne
 * sont que des cumuls des journaux en partie double (docs/specs/12-modele-donnees.md) ; toute valeur qui s'en écarte,
 * ou toute écriture qui ne s'annule pas, est une écriture passée hors des journaux. Toutes les valeurs attendues sont 0.
 */
export interface LedgerAudit {
  /** Comptes dont le solde diffère de la somme de leurs lignes. */
  accountMismatches: number;
  /** Écritures dont les lignes ne somment pas à zéro. */
  unbalancedEntries: number;
  /** Somme des soldes de tous les comptes du monde (monnaie créée par un robinet, détruite par un puits : nulle). */
  balanceSum: number;
  /** Stocks dont la quantité diffère des entrées moins les sorties du journal des stocks. */
  inventoryMismatches: number;
}

export async function auditLedger(db: Db, worldIds: readonly string[]): Promise<LedgerAudit> {
  const worlds = sql.join(worldIds.map((id) => sql`${id}::uuid`));
  const one = async (query: ReturnType<typeof sql<{ n: string | null }>>) =>
    Number((await query.execute(db)).rows[0]?.n ?? 0);
  return {
    accountMismatches: await one(sql<{ n: string }>`
      select count(*) as n from game.accounts a
       where a.world_id in (${worlds})
         and a.balance <> coalesce((select sum(l.amount) from game.ledger_lines l where l.account_id = a.id), 0)`),
    unbalancedEntries: await one(sql<{ n: string }>`
      select count(*) as n from (
        select e.id from game.ledger_entries e join game.ledger_lines l on l.entry_id = e.id
         where e.world_id in (${worlds}) group by e.id having sum(l.amount) <> 0) unbalanced`),
    balanceSum: await one(sql<{ n: string }>`
      select coalesce(sum(balance), 0) as n from game.accounts where world_id in (${worlds})`),
    inventoryMismatches: await one(sql<{ n: string }>`
      select count(*) as n from game.inventories i
       where i.world_id in (${worlds})
         and i.quantity <> coalesce((select sum(s.quantity) from game.stock_ledger s where s.to_inventory_id = i.id), 0)
                         - coalesce((select sum(s.quantity) from game.stock_ledger s where s.from_inventory_id = i.id), 0)`),
  };
}

/** Écarts du contrôle, un texte par anomalie ; liste vide si le grand livre est équilibré. */
export function ledgerBreaches(audit: LedgerAudit): string[] {
  const labels: Record<keyof LedgerAudit, string> = {
    accountMismatches: 'comptes dont le solde diffère de leurs lignes',
    unbalancedEntries: 'écritures non équilibrées',
    balanceSum: 'oboles de somme des soldes',
    inventoryMismatches: 'stocks qui diffèrent du journal des stocks',
  };
  return (Object.keys(labels) as (keyof LedgerAudit)[])
    .filter((key) => audit[key] !== 0)
    .map((key) => `${audit[key]} ${labels[key]}`);
}
