import type { TempleTreasuryRules } from '@oikos/config';
import { dailyCloseAt, gameDayAt, templeLoanCap, type HonorCreditTier } from '@oikos/sim';
import { sql } from 'kysely';
import { config, setOwedToLoans, type City } from './city';
import { assertAdmitted, type Seller } from './strategy';

/*
 * Finance de la stratégie scriptée (#764, docs/specs/05-economie.md 5.4 et 5.5) : des maisons empruntent au temple.
 * Une maison emprunte sans dépenser ce qu'elle doit (`cash` le déduit) : l'échéance est toujours couverte, aucun prêt
 * ne passe en défaut. Les rôles se tirent du rang de la maison parmi celles du banc, toutes cités confondues, comme
 * l'esquive des liturgies. Ce sont des choix du banc, pas de l'équilibrage du jeu : le taux, les durées et les plafonds
 * sont ceux de la configuration.
 */
/** Une maison sur `TEMPLE_EVERY`, au rang `TEMPLE_RANK`, emprunte au temple dès qu'elle n'y doit rien. */
export const TEMPLE_EVERY = 4;
const TEMPLE_RANK = 1;
/** Premier jour où le banc emprunte ; avant, les maisons s'établissent. */
export const FINANCE_FROM = 4;

/** Ce que le banc a emprunté au temple. */
export interface Finance {
  templeLoans: number;
  templePrincipal: number;
}
export const newFinance = (): Finance => ({ templeLoans: 0, templePrincipal: 0 });

/** Rôle de la maison de rang `rank` : vrai si `rank` est celui que `every` désigne. */
export const hasRole = (rank: number, every: number, offset: number) => rank % every === offset;

/** Prêt du temple que la maison de Timè `honor` demande : le plafond de son palier, pour la plus courte durée admise : il emprunte puis rembourse chaque semaine. */
export function templeAsk(rules: TempleTreasuryRules, honor: number) {
  const principal = templeLoanCap(honor, rules.principalCaps as readonly HonorCreditTier[]);
  return principal > 0
    ? { principal, termDays: Math.min(...rules.termDays), rateBps: rules.policyRateBps }
    : null;
}

/**
 * Prêt daté de l'instant de jeu `now` : la base le date de l'instant réel, et la clôture juge de son échéance à l'instant
 * de jeu (comme `dateShip`). Emprunté ce jour-là, il échoit à la clôture `termDays` jours après.
 */
async function dateLoan(city: City, loanId: string, termDays: number, now: Date) {
  const borrowedDay = gameDayAt(now, config.clock);
  await city.owner.transaction().execute(async (trx) => {
    await sql`alter table game.loans disable trigger loans_guard`.execute(trx);
    await sql`update game.loans set borrowed_day = ${borrowedDay}, due_day = ${borrowedDay + termDays},
      due_at = ${dailyCloseAt(borrowedDay + termDays, config.clock)}, created_at = ${now}
      where id = ${loanId}`.execute(trx);
    await sql`alter table game.loans enable trigger loans_guard`.execute(trx);
  });
}

/** Reste dû des prêts de la maison, que sa trésorerie de décision déduit ; vrai si elle doit encore au temple. */
async function syncLoans(city: City, house: Seller) {
  const loans = await sql<{ outstanding: string; lender: string }>`select outstanding, lender
    from game.loans where borrower_house_id = ${house.houseId} and status <> 'repaid'`.execute(
    city.db,
  );
  setOwedToLoans(
    house.houseId,
    loans.rows.reduce((sum, row) => sum + Number(row.outstanding), 0),
  );
  return loans.rows.some((row) => row.lender === 'temple');
}

/**
 * Matinée financière d'une maison de rang `rank`, jouée une fois sa récolte faite et les ordres de la veille retirés :
 * elle met à jour ce qu'elle doit, puis emprunte au temple si elle n'y doit rien.
 */
export async function financeMorning(
  city: City,
  house: Seller,
  rank: number,
  day: number,
  now: Date,
  finance: Finance,
) {
  const owesTemple = await syncLoans(city, house);
  const temple = config.templeTreasury;
  if (day < FINANCE_FROM || !temple || owesTemple || !hasRole(rank, TEMPLE_EVERY, TEMPLE_RANK))
    return;
  const honor = await sql<{ honor: string }>`select honor from game.honor
    where house_id = ${house.houseId}`.execute(city.db);
  const ask = templeAsk(temple, Number(honor.rows[0]?.honor ?? 0));
  if (!ask) return;
  const borrowed = await city.send(house.user, 'loan.borrowFromTemple', {
    principal: ask.principal,
    termDays: ask.termDays,
    expectedRateBps: ask.rateBps,
  });
  assertAdmitted(borrowed, false, 'loan.borrowFromTemple');
  await dateLoan(city, borrowed.data.loanId, ask.termDays, now);
  finance.templeLoans += 1;
  finance.templePrincipal += ask.principal;
  await syncLoans(city, house);
}

/** Prêts du temple d'un monde, d'après la table des prêts : principal encore dû (robinet) et intérêts payés (puits). */
export async function templeBalance(city: City) {
  const { rows } = await sql<{ lent: string; interest: string }>`select
      coalesce(sum(principal - principal_repaid), 0) as lent, coalesce(sum(interest_repaid), 0) as interest
    from game.loans where world_id = ${city.worldId} and lender = 'temple'`.execute(city.db);
  return { lent: Number(rows[0]?.lent ?? 0), interest: Number(rows[0]?.interest ?? 0) };
}
