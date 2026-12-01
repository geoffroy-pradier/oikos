import { z } from 'zod';

/**
 * Banques lues par le client (5.4, 10). Une banque est publique dans son monde (`banks`) ; les dépôts, les offres reçues
 * et la banque de la maison ne se lisent que pour sa seule maison. Les taux et bornes viennent de la configuration :
 * l'écran ne fait qu'annoncer, l'API fait foi.
 */

const id = z.string().min(1);
const money = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const rate = z.number().int().min(0).max(1_000_000);

/** Colonnes lues dans `banks`. */
export const BANK_COLUMNS = 'id, city_id, house_id, name, deposit_rate_bps, loan_rate_bps';
const bankRow = z.object({
  id,
  city_id: id,
  house_id: id,
  name: z.string(),
  deposit_rate_bps: rate,
  loan_rate_bps: rate,
});
/** Banque d'un joueur, avec ses taux annuels affichés en points de base. */
export interface Bank {
  id: string;
  cityId: string;
  houseId: string;
  name: string;
  depositRateBps: number;
  loanRateBps: number;
}
/** Banques du monde, par cité puis par nom ; `null` si une ligne est illisible. */
export function parseBanks(rows: unknown): Bank[] | null {
  const parsed = z.array(bankRow).safeParse(rows);
  if (!parsed.success) return null;
  return parsed.data
    .map((row) => ({
      id: row.id,
      cityId: row.city_id,
      houseId: row.house_id,
      name: row.name,
      depositRateBps: row.deposit_rate_bps,
      loanRateBps: row.loan_rate_bps,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Colonnes lues dans `my_deposits`. */
export const DEPOSIT_COLUMNS = 'id, bank_id, balance';
const depositRow = z.object({ id, bank_id: id, balance: money });
/** Dépôts de la maison, par banque : le solde en oboles, intérêts compris. */
export function parseDeposits(rows: unknown): Map<string, number> | null {
  const parsed = z.array(depositRow).safeParse(rows);
  if (!parsed.success) return null;
  return new Map(parsed.data.map((row) => [row.bank_id, row.balance]));
}
