import { z } from 'zod';

/**
 * Banques lues par le client (5.4, 10). Une banque est publique dans son monde (`banks`) ; les dépôts, les offres reçues
 * et la banque de la maison ne se lisent que pour sa seule maison. Les taux et bornes viennent de la configuration :
 * l'écran ne fait qu'annoncer, l'API fait foi.
 */

const id = z.string().min(1);
const money = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const rate = z.number().int().min(0).max(1_000_000);
const days = z.number().int().min(1).max(366);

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
export const DEPOSIT_COLUMNS = 'id, bank_id, balance, coverage_bps';
const depositRow = z.object({
  id,
  bank_id: id,
  balance: money,
  coverage_bps: z.number().int().min(0).max(10_000).nullable(),
});
/** Dépôt de la maison dans une banque. */
export interface Deposit {
  /** Solde en oboles, intérêts compris. */
  balance: number;
  /**
   * Couverture de la banque (#1402) : son coffre rapporté aux dépôts qu'elle doit, en points de base, arrondie à
   * l'inférieur et bornée à 100 % ; nulle pour un dépôt soldé, que la base ne la montre qu'aux déposants.
   */
  coverageBps: number | null;
}
/** Dépôts de la maison, par banque ; `null` si une ligne est illisible. */
export function parseDeposits(rows: unknown): Map<string, Deposit> | null {
  const parsed = z.array(depositRow).safeParse(rows);
  if (!parsed.success) return null;
  return new Map(
    parsed.data.map((row) => [
      row.bank_id,
      { balance: row.balance, coverageBps: row.coverage_bps },
    ]),
  );
}

/** Règles des banques (`bank_rules`) : droit de fondation, capital minimal, réserve, bornes des taux. */
export interface BankRules {
  charterFee: number;
  minCapital: number;
  reserveRatioBps: number;
  depositRate: { min: number; max: number };
  loanRate: { min: number; max: number };
}
export const BANK_RULES_COLUMNS =
  'charter_fee_oboles, min_capital_oboles, reserve_ratio_bps, deposit_rate_min_bps, deposit_rate_max_bps, loan_rate_min_bps, loan_rate_max_bps';
const rulesRow = z.object({
  charter_fee_oboles: money,
  min_capital_oboles: money,
  reserve_ratio_bps: z.number().int().min(0).max(10_000),
  deposit_rate_min_bps: rate,
  deposit_rate_max_bps: rate,
  loan_rate_min_bps: rate,
  loan_rate_max_bps: rate,
});
/** Sans ligne, aucune banque ne se fonde ni ne prête : `'closed'` ; `null` si la ligne est illisible. */
export function parseBankRules(rows: unknown): BankRules | 'closed' | null {
  if (!Array.isArray(rows)) return null;
  if (rows.length === 0) return 'closed';
  const parsed = rulesRow.safeParse(rows[0]);
  if (!parsed.success) return null;
  const row = parsed.data;
  return {
    charterFee: row.charter_fee_oboles,
    minCapital: row.min_capital_oboles,
    reserveRatioBps: row.reserve_ratio_bps,
    depositRate: { min: row.deposit_rate_min_bps, max: row.deposit_rate_max_bps },
    loanRate: { min: row.loan_rate_min_bps, max: row.loan_rate_max_bps },
  };
}

/** Colonnes lues dans `my_bank`. */
export const MY_BANK_COLUMNS =
  'id, name, deposit_rate_bps, loan_rate_bps, vault, required_reserve, deposits, depositors, loans';
const myBankRow = z.object({
  id,
  name: z.string(),
  deposit_rate_bps: rate,
  loan_rate_bps: rate,
  vault: money,
  required_reserve: money.nullable(),
  deposits: money,
  depositors: z.number().int().min(0),
  loans: money,
});
/** Banque de la maison : coffre, réserve exigée, dépôts dus, prêts en cours (reste dû) et taux affichés. */
export interface MyBank {
  id: string;
  name: string;
  depositRateBps: number;
  loanRateBps: number;
  vault: number;
  requiredReserve: number;
  deposits: number;
  depositors: number;
  loans: number;
}
/** La banque de la maison, `'none'` sans banque ; `null` si la ligne est illisible. */
export function parseMyBank(rows: unknown): MyBank | 'none' | null {
  if (!Array.isArray(rows)) return null;
  if (rows.length === 0) return 'none';
  const parsed = myBankRow.safeParse(rows[0]);
  if (!parsed.success) return null;
  const row = parsed.data;
  return {
    id: row.id,
    name: row.name,
    depositRateBps: row.deposit_rate_bps,
    loanRateBps: row.loan_rate_bps,
    vault: row.vault,
    requiredReserve: row.required_reserve ?? 0,
    deposits: row.deposits,
    depositors: row.depositors,
    loans: row.loans,
  };
}

/** Colonnes lues dans `my_loan_offers`. */
export const OFFER_COLUMNS =
  'id, bank_name, bank_city_id, principal, rate_bps, term_days, interest, collateral_kind, collateral_city_id, collateral_good_id, collateral_quantity, collateral_property_id, collateral_ship_id, collateral_to_city_id, status, created_at';
const offerBase = z.object({
  id,
  principal: money,
  rate_bps: rate,
  term_days: days,
  interest: money,
  collateral_kind: z.enum(['stock', 'property', 'voyage']),
  collateral_city_id: id.nullable(),
  collateral_good_id: z.string().nullable(),
  collateral_quantity: money.nullable(),
  collateral_property_id: id.nullable(),
  collateral_ship_id: id.nullable(),
  collateral_to_city_id: id.nullable(),
  status: z.string(),
  created_at: z.string(),
});
const offerRow = offerBase.extend({ bank_name: z.string(), bank_city_id: id });
/** Garantie d'une offre : un stock, un logement ou, pour un prêt maritime, un navire sur une route. */
export type OfferCollateral =
  | { kind: 'stock'; cityId: string; goodId: string; quantity: number }
  | { kind: 'property'; propertyId: string }
  | { kind: 'voyage'; shipId: string; fromCityId: string; toCityId: string };
/** Offre de prêt reçue par la maison, ouverte. */
export interface LoanOffer {
  id: string;
  bankName: string;
  bankCityId: string;
  principal: number;
  rateBps: number;
  termDays: number;
  /** Intérêt simple de ces conditions, fixé à l'acceptation. */
  interest: number;
  collateral: OfferCollateral;
}
const collateralOf = (row: z.infer<typeof offerBase>): OfferCollateral | null => {
  if (row.collateral_kind === 'stock')
    return row.collateral_city_id && row.collateral_good_id && row.collateral_quantity
      ? {
          kind: 'stock',
          cityId: row.collateral_city_id,
          goodId: row.collateral_good_id,
          quantity: row.collateral_quantity,
        }
      : null;
  if (row.collateral_kind === 'property')
    return row.collateral_property_id
      ? { kind: 'property', propertyId: row.collateral_property_id }
      : null;
  return row.collateral_ship_id && row.collateral_city_id && row.collateral_to_city_id
    ? {
        kind: 'voyage',
        shipId: row.collateral_ship_id,
        fromCityId: row.collateral_city_id,
        toCityId: row.collateral_to_city_id,
      }
    : null;
};
/** Offres ouvertes, la plus récente d'abord ; `null` si une ligne, ou sa garantie, est illisible. */
export function parseLoanOffers(rows: unknown): LoanOffer[] | null {
  const parsed = z.array(offerRow).safeParse(rows);
  if (!parsed.success) return null;
  const offers: (LoanOffer & { createdAt: string })[] = [];
  for (const row of parsed.data) {
    if (row.status !== 'open') continue;
    const collateral = collateralOf(row);
    if (!collateral) return null;
    offers.push({
      id: row.id,
      bankName: row.bank_name,
      bankCityId: row.bank_city_id,
      principal: row.principal,
      rateBps: row.rate_bps,
      termDays: row.term_days,
      interest: row.interest,
      collateral,
      createdAt: row.created_at,
    });
  }
  return offers.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** Colonnes lues dans `my_bank_loan_offers`. */
export const BANK_OFFER_COLUMNS = OFFER_COLUMNS.replace(
  'bank_name, bank_city_id',
  'borrower_house_id',
);
const bankOfferRow = offerBase.extend({ borrower_house_id: id });
/** Offre de la banque de la maison, ouverte. */
export interface BankOffer {
  id: string;
  borrowerId: string;
  principal: number;
  rateBps: number;
  termDays: number;
  interest: number;
  collateral: OfferCollateral;
}
/** Offres ouvertes de la banque de la maison, la plus récente d'abord ; `null` si une ligne est illisible. */
export function parseBankOffers(rows: unknown): BankOffer[] | null {
  const parsed = z.array(bankOfferRow).safeParse(rows);
  if (!parsed.success) return null;
  const offers: (BankOffer & { createdAt: string })[] = [];
  for (const row of parsed.data) {
    if (row.status !== 'open') continue;
    const collateral = collateralOf(row);
    if (!collateral) return null;
    offers.push({
      id: row.id,
      borrowerId: row.borrower_house_id,
      principal: row.principal,
      rateBps: row.rate_bps,
      termDays: row.term_days,
      interest: row.interest,
      collateral,
      createdAt: row.created_at,
    });
  }
  return offers.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** Colonnes lues dans `bank_borrower_ships`. */
export const BORROWER_SHIP_COLUMNS = 'id, house_id, class_id, docked_city_id';
const borrowerShipRow = z.object({
  id,
  house_id: id,
  class_id: z.string().min(1),
  docked_city_id: id,
});
/** Navire à quai d'un emprunteur possible, que le banquier nomme dans une offre de prêt maritime (#1147). */
export interface BorrowerShip {
  id: string;
  classId: string;
  dockedCityId: string;
}
/** Navires à quai de la maison `houseId`, dans l'ordre de leur identifiant ; `null` si une ligne est illisible. */
export function parseBorrowerShips(rows: unknown, houseId: string): BorrowerShip[] | null {
  const parsed = z.array(borrowerShipRow).safeParse(rows);
  if (!parsed.success) return null;
  return parsed.data
    .filter((row) => row.house_id === houseId)
    .map((row) => ({ id: row.id, classId: row.class_id, dockedCityId: row.docked_city_id }))
    .sort((a, b) => a.id.localeCompare(b.id));
}
