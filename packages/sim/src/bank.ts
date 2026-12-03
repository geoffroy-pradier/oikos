/**
 * Banques de joueurs (trapeza, docs/specs/05-economie.md, 5.4 ; #726, #727, #1402) : réserve exigée d'une banque, fonds
 * propres et capital que la maison peut retirer de son coffre, intérêt du jour d'un dépôt, en entiers. La base rend la
 * même réserve (`public.my_bank`), vérifie le même intérêt (`game.bank_deposit_movements`) et refuse un retrait de
 * capital au-delà des fonds propres (`game.check_bank_capital_equity`).
 */

/** Points de base d'un ratio entier, jours d'une année : conversions d'unités, pas d'équilibrage. */
const BPS = 10_000n;
const DAYS_PER_YEAR = 365n;
/** Plus grand solde d'un dépôt : les entiers sûrs des clients, que la base garde aussi. */
const MAX_BALANCE = BigInt(Number.MAX_SAFE_INTEGER);
/** Plus grand taux annuel qu'une banque affiche, en points de base, comme la base le borne. */
const MAX_RATE_BPS = 1_000_000;

/** Règles de la réserve, telles que la configuration les tient (`banks`). */
export interface BankReserveRules {
  /** Capital minimal de la banque, en oboles : plancher de la réserve exigée. */
  minCapitalOboles: number;
  /** Réserve exigée en part des dépôts, en points de base. */
  reserveRatioBps: number;
}

const check = (value: number, name: string, max: number) => {
  if (!Number.isSafeInteger(value) || value < 0 || value > max)
    throw new RangeError(`${name} is out of range`);
};

/**
 * Réserve exigée d'une banque dont les déposants détiennent `deposits` oboles (#727) : le plus grand du
 * capital minimal et de la part `reserveRatioBps` des dépôts, arrondie à l'obole supérieure. L'arrondi ne joue jamais
 * contre les déposants ; une banque sans dépôt garde au moins son capital minimal.
 */
export function bankRequiredReserve(deposits: bigint, rules: BankReserveRules): bigint {
  if (deposits < 0n) throw new RangeError('deposits must not be negative');
  check(rules.minCapitalOboles, 'minCapitalOboles', Number.MAX_SAFE_INTEGER);
  check(rules.reserveRatioBps, 'reserveRatioBps', 10_000);
  const share = (deposits * BigInt(rules.reserveRatioBps) + BPS - 1n) / BPS;
  const floor = BigInt(rules.minCapitalOboles);
  return share > floor ? share : floor;
}

/**
 * Capital que la maison peut retirer d'un coffre de `vault` oboles sous une réserve exigée de `reserve` oboles : ce qui
 * l'excède, rien si le coffre est à la réserve ou en dessous (une réserve relevée par une version nouvelle de la
 * configuration ne vide pas un coffre, elle en bloque les retraits).
 */
export function bankWithdrawableCapital(vault: bigint, reserve: bigint): bigint {
  if (vault < 0n) throw new RangeError('a vault is never overdrawn');
  if (reserve < 0n) throw new RangeError('reserve must not be negative');
  return vault > reserve ? vault - reserve : 0n;
}

/** Ce qui borne le capital qu'une banque laisse sortir de son coffre (#1402). */
export interface BankBalanceSheet {
  /** Coffre, en oboles. */
  vault: bigint;
  /** Réserve exigée (`bankRequiredReserve`), en oboles. */
  reserve: bigint;
  /** Principal encore dû des prêts en cours de la banque, sans leurs intérêts, en oboles. */
  loans: bigint;
  /** Dépôts que la banque doit, intérêts crédités compris, en oboles. */
  deposits: bigint;
}

/**
 * Fonds propres d'une banque (#1402) : coffre et principal des prêts en cours, moins les dépôts dus ; négatifs quand
 * elle doit à ses déposants plus qu'elle n'a.
 */
export function bankEquity(sheet: Omit<BankBalanceSheet, 'reserve'>): bigint {
  if (sheet.vault < 0n || sheet.loans < 0n || sheet.deposits < 0n)
    throw new RangeError('a balance sheet holds no negative amount');
  return sheet.vault + sheet.loans - sheet.deposits;
}

/**
 * Capital que la maison peut retirer du coffre de sa banque (#1402) : ce que le coffre excède la réserve exigée
 * (`bankWithdrawableCapital`), et jamais plus que ses fonds propres (`bankEquity`), si bien qu'un retrait ne prend
 * jamais la monnaie des déposants, même au-dessus de la réserve. Rien si les fonds propres sont nuls ou négatifs.
 * `bound` dit laquelle des deux bornes retient le retrait (`reserve` à égalité).
 */
export function bankFreeCapital(sheet: BankBalanceSheet): {
  amount: bigint;
  bound: 'reserve' | 'equity';
} {
  const aboveReserve = bankWithdrawableCapital(sheet.vault, sheet.reserve);
  const equity = bankEquity(sheet);
  if (equity < aboveReserve) return { amount: equity > 0n ? equity : 0n, bound: 'equity' };
  return { amount: aboveReserve, bound: 'reserve' };
}

/**
 * Intérêt du jour d'un dépôt de `balance` oboles au taux annuel affiché `rateBps` (#727) : solde × taux ÷ (10 000 × 365),
 * arrondi à l'obole inférieure, si bien qu'un petit dépôt ou un taux nul ne rapporte rien. L'intérêt s'ajoute à la
 * créance du déposant, sans monnaie nouvelle ; ajouté chaque jour, il se compose. Rogné pour que le solde reste dans
 * les entiers sûrs.
 */
export function bankDepositInterest(balance: bigint, rateBps: number): bigint {
  if (balance < 0n || balance > MAX_BALANCE) throw new RangeError('balance is out of range');
  check(rateBps, 'rateBps', MAX_RATE_BPS);
  const interest = (balance * BigInt(rateBps)) / (BPS * DAYS_PER_YEAR);
  return interest < MAX_BALANCE - balance ? interest : MAX_BALANCE - balance;
}

/**
 * Principal qu'une banque peut encore prêter (#728) : ce que son coffre de `vault` oboles excède la réserve exigée de
 * `reserve` oboles, comme pour un retrait de capital. Un prêt qui passerait le coffre sous la réserve est refusé ; un
 * coffre à la réserve, ou sous elle après une réserve relevée, ne prête rien.
 */
export function bankLendable(vault: bigint, reserve: bigint): bigint {
  return bankWithdrawableCapital(vault, reserve);
}
