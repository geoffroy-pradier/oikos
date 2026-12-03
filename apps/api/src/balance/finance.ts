import type { BankRules, TempleTreasuryRules } from '@oikos/config';
import {
  bankLendable,
  bankRequiredReserve,
  dailyCloseAt,
  gameDayAt,
  templeLoanCap,
  type HonorCreditTier,
} from '@oikos/sim';
import { sql } from 'kysely';
import { cash, config, recipeOf, referenceOf, setOwedToLoans, type City } from './city';
import { reserveOf } from './liturgy';
import { assertAdmitted, type Seller } from './strategy';

/*
 * Finance de la stratégie scriptée (#764, docs/specs/05-economie.md 5.4 et 5.5) : des maisons empruntent au temple, des
 * banques se fondent, des maisons y déposent et empruntent sur gage de leur stock.
 * Une maison emprunte sans dépenser ce qu'elle doit (`cash` le déduit) : l'échéance est toujours couverte, aucun prêt
 * ne passe en défaut. Les rôles se tirent du rang de la maison parmi celles du banc, toutes cités confondues, comme
 * l'esquive des liturgies. Ce sont des choix du banc, pas de l'équilibrage du jeu : le taux, les durées et les plafonds
 * sont ceux de la configuration.
 */
/** Une maison sur `TEMPLE_EVERY`, au rang `TEMPLE_RANK`, emprunte au temple dès qu'elle n'y doit rien. */
export const TEMPLE_EVERY = 4;
const TEMPLE_RANK = 1;
/** Une maison sur `PLEDGE_EVERY`, au rang `PLEDGE_RANK`, emprunte à une banque sur le gage de son stock. */
export const PLEDGE_EVERY = 5;
const PLEDGE_RANK = 2;
/** Une maison sur `DEPOSIT_EVERY`, au rang `DEPOSIT_RANK`, dépose une fois dans une banque qui n'est pas la sienne. */
export const DEPOSIT_EVERY = 4;
const DEPOSIT_RANK = 3;
/** Part de la trésorerie disponible, en dénominateur, que dépose un déposant. */
const DEPOSIT_SHARE = 3;
/** Part du stock libre d'un bien produit, en dénominateur, qu'un emprunteur gage. */
const PLEDGE_STOCK_SHARE = 2;
/** Principal d'un prêt gagé, en part de la valeur de référence du gage (points de base). */
const PLEDGE_LOAN_TO_VALUE_BPS = 5_000;
/** Durée d'un prêt gagé, en jours de jeu. */
const PLEDGE_TERM_DAYS = 14;
/** Capital versé à la fondation, en multiple du capital minimal. */
const BANK_CAPITAL_MULTIPLE = 2;
/** Premier jour où le banc emprunte, dépose et fonde ; avant, les maisons s'établissent. */
export const FINANCE_FROM = 4;
/** Cités qui ont une banque, quand le scénario les joue. */
export const BANK_CITIES = ['kalliste', 'dikaia', 'emporion'] as const;

/** Une banque fondée par le banc. */
export interface BenchBank {
  bankId: string;
  houseId: string;
  citySlug: string;
  user: string;
}
/** Ce que le banc a emprunté, fondé, déposé, et armé en mer. */
export interface Finance {
  banks: BenchBank[];
  /** Banques que fondent les maisons qui esquivent leurs liturgies par le coffre (#1150) : elles n'offrent rien aux autres. */
  vaults: BenchBank[];
  /** Droits de fondation payés, en oboles (puits `sink_bank_charter`). */
  charterOboles: number;
  templeLoans: number;
  templePrincipal: number;
  deposits: number;
  depositedOboles: number;
  pledgedLoans: number;
  pledgedOboles: number;
  /** Prêts maritimes pris au départ d'un voyage (#764), et leur principal. */
  bottomryLoans: number;
  bottomryOboles: number;
  /** Galères d'escorte armées, et départs qu'elles ont escortés. */
  galleys: number;
  escorted: number;
}
export const newFinance = (): Finance => ({
  banks: [],
  vaults: [],
  charterOboles: 0,
  templeLoans: 0,
  templePrincipal: 0,
  deposits: 0,
  depositedOboles: 0,
  pledgedLoans: 0,
  pledgedOboles: 0,
  bottomryLoans: 0,
  bottomryOboles: 0,
  galleys: 0,
  escorted: 0,
});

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
export async function dateLoan(city: City, loanId: string, termDays: number, now: Date) {
  const borrowedDay = gameDayAt(now, config.clock);
  await city.owner.transaction().execute(async (trx) => {
    await sql`alter table game.loans disable trigger loans_guard`.execute(trx);
    await sql`update game.loans set borrowed_day = ${borrowedDay}, due_day = ${borrowedDay + termDays},
      due_at = ${dailyCloseAt(borrowedDay + termDays, config.clock)}, created_at = ${now}
      where id = ${loanId}`.execute(trx);
    await sql`alter table game.loans enable trigger loans_guard`.execute(trx);
  });
}

/**
 * Reste dû des prêts de la maison, que sa trésorerie de décision déduit, et stock qu'une banque retient pour ceux qui
 * sont en cours ; dit si elle doit encore au temple et à une banque.
 */
export async function syncLoans(city: City, house: Seller) {
  const loans = await sql<{ outstanding: string; lender: string }>`select outstanding, lender
    from game.loans where borrower_house_id = ${house.houseId} and status <> 'repaid'`.execute(
    city.db,
  );
  setOwedToLoans(
    city,
    house.houseId,
    loans.rows.reduce((sum, row) => sum + Number(row.outstanding), 0),
  );
  // Le stock gagé, la base le retient comme une vente en attente (`reserved`, 5.4) : `morning` ne le met déjà pas en
  // vente ; le décompter une seconde fois gardait hors du marché, le jour du gage, autant de stock libre (#1150).
  const held = await sql<{
    good_id: string;
  }>`select o.collateral_good_id as good_id
    from game.loans l join game.bank_loan_offers o on o.id = l.offer_id
    where l.borrower_house_id = ${house.houseId} and l.status <> 'repaid' and o.collateral_kind = 'stock'`.execute(
    city.db,
  );
  return { temple: loans.rows.some((row) => row.lender === 'temple'), bank: held.rows.length > 0 };
}

/** Gage d'un prêt de banque : une part du stock libre d'un bien, et le principal qu'une banque en prête (au plus `lendable`). */
export function pledgeOffer(
  stock: readonly { goodId: string; free: number; reference: number }[],
  lendable: number,
) {
  const best = [...stock]
    .map((row) => ({ ...row, quantity: Math.floor(row.free / PLEDGE_STOCK_SHARE) }))
    .filter((row) => row.quantity > 0)
    .sort((a, b) => b.quantity * b.reference - a.quantity * a.reference)[0];
  if (!best) return null;
  const principal = Math.min(
    Math.floor((best.quantity * best.reference * PLEDGE_LOAN_TO_VALUE_BPS) / 10_000),
    lendable,
  );
  return principal > 0 ? { goodId: best.goodId, quantity: best.quantity, principal } : null;
}

/** Ce que la banque peut encore prêter : son coffre moins la réserve que ses dépôts, intérêts compris, exigent. */
export async function lendableOf(city: City, bank: BenchBank, rules: BankRules) {
  const { rows } = await sql<{ vault: string; owed: string }>`select
      (select balance from game.bank_vaults() where bank_id = ${bank.bankId}) as vault,
      (select coalesce(sum(balance), 0) from game.bank_deposits where bank_id = ${bank.bankId}) as owed`.execute(
    city.db,
  );
  const [vault, owed] = [BigInt(rows[0]?.vault ?? 0), BigInt(rows[0]?.owed ?? 0)];
  return Number(bankLendable(vault, bankRequiredReserve(owed, rules)));
}

/**
 * Banquier d'une cité : la maison la plus riche qui paie `required`. Jamais une maison qui esquive par le coffre (#1150),
 * même avant qu'elle ait fondé sa banque : `bank.found` lui refuserait ensuite la sienne (`BANK_EXISTS`).
 */
export function bankerOf<T extends { house: { houseId: string }; spendable: number }>(
  funded: readonly T[],
  required: number,
  vaulter: (houseId: string) => boolean,
) {
  return funded
    .filter((each) => each.spendable >= required && !vaulter(each.house.houseId))
    .sort((a, b) => b.spendable - a.spendable)[0];
}

/** Fonde, ce matin, la banque de chaque cité de `BANK_CITIES` du scénario qui n'en a pas : la maison la plus riche qui peut payer. */
export async function foundBanks(
  settlements: readonly { city: City; houses: Seller[] }[],
  finance: Finance,
  vaulter: (houseId: string) => boolean,
) {
  const rules = config.banks;
  if (!rules) return;
  for (const { city, houses } of settlements) {
    if (!(BANK_CITIES as readonly string[]).includes(city.slug)) continue;
    if (finance.banks.some((bank) => bank.citySlug === city.slug)) continue;
    const capital = rules.minCapitalOboles * BANK_CAPITAL_MULTIPLE;
    const funded = [];
    for (const house of houses)
      funded.push({ house, spendable: (await cash(city, house.houseId)) - reserveOf(city, house) });
    const banker = bankerOf(funded, capital + rules.charterFeeOboles, vaulter);
    if (!banker) continue;
    const found = await city.send(banker.house.user, 'bank.found', {
      name: `Trapeza ${city.slug}`,
      capital,
      expectedCharterFee: rules.charterFeeOboles,
    });
    assertAdmitted(found, false, 'bank.found');
    finance.banks.push({
      bankId: found.data.bankId,
      houseId: banker.house.houseId,
      citySlug: city.slug,
      user: banker.house.user,
    });
    finance.charterOboles += found.data.charterFee;
  }
}

/**
 * Matinée financière d'une maison de rang `rank`, jouée une fois sa récolte faite et les ordres de la veille retirés
 * (tout son stock est libre) : elle met à jour ce qu'elle doit, emprunte au temple, dépose, ou gage son stock.
 */
export async function financeMorning(
  city: City,
  house: Seller,
  rank: number,
  day: number,
  now: Date,
  finance: Finance,
  deposited: Set<string>,
) {
  const owes = await syncLoans(city, house);
  if (day < FINANCE_FROM) return;
  const temple = config.templeTreasury;
  if (temple && !owes.temple && hasRole(rank, TEMPLE_EVERY, TEMPLE_RANK)) {
    const honor = await sql<{ honor: string }>`select honor from game.honor
      where house_id = ${house.houseId}`.execute(city.db);
    const ask = templeAsk(temple, Number(honor.rows[0]?.honor ?? 0));
    if (ask) {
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
  }
  const rules = config.banks;
  const others = finance.banks.filter((bank) => bank.houseId !== house.houseId);
  if (!rules || others.length === 0) return;
  if (!deposited.has(house.houseId) && hasRole(rank, DEPOSIT_EVERY, DEPOSIT_RANK)) {
    const bank = others[rank % others.length] ?? others[0];
    const spendable = (await cash(city, house.houseId)) - reserveOf(city, house);
    const amount = Math.floor(spendable / DEPOSIT_SHARE);
    if (bank && amount > 0) {
      const rate = await sql<{ rate: number }>`select deposit_rate_bps as rate from game.banks
        where id = ${bank.bankId}`.execute(city.db);
      const done = await city.send(house.user, 'bank.deposit', {
        bankId: bank.bankId,
        amount,
        expectedRateBps: rate.rows[0]?.rate ?? 0,
      });
      assertAdmitted(done, false, 'bank.deposit');
      deposited.add(house.houseId);
      finance.deposits += 1;
      finance.depositedOboles += amount;
    }
  }
  if (!owes.bank && hasRole(rank, PLEDGE_EVERY, PLEDGE_RANK))
    await pledge(city, house, now, finance, others, rules);
}

/** Prêt gagé : la banque offre, la maison accepte, le stock gagé est retenu par la base et ne se vend plus. */
async function pledge(
  city: City,
  house: Seller,
  now: Date,
  finance: Finance,
  banks: readonly BenchBank[],
  rules: BankRules,
) {
  // Un gage n'est ni un intrant de la maison ni un bien qu'elle garde pour une rénovation : la base le retient.
  const inputs = new Set(
    house.sites.flatMap((site) => recipeOf(site.recipeId).inputs.map((stack) => stack.goodId)),
  );
  const rows = await city.db
    .selectFrom('game.inventories')
    .select(['good_id', 'quantity', 'reserved'])
    .where('house_id', '=', house.houseId)
    .where('city_id', '=', city.cityId)
    .execute();
  const stock = rows
    .filter((row) => !inputs.has(row.good_id) && !house.kept?.has(row.good_id))
    .map((row) => ({
      goodId: row.good_id,
      free: Number(row.quantity) - Number(row.reserved),
      reference: referenceOf(row.good_id),
    }));
  for (const bank of banks) {
    const offer = pledgeOffer(stock, await lendableOf(city, bank, rules));
    if (!offer) continue;
    const terms = {
      principal: offer.principal,
      rateBps: rules.loanRateBps.min,
      termDays: PLEDGE_TERM_DAYS,
      collateral: {
        kind: 'stock',
        cityId: city.cityId,
        goodId: offer.goodId,
        quantity: offer.quantity,
      },
    };
    const offered = await city.send(bank.user, 'bank.offerLoan', {
      borrowerHouseId: house.houseId,
      ...terms,
    });
    assertAdmitted(offered, false, 'bank.offerLoan');
    const accepted = await city.send(house.user, 'loan.acceptOffer', {
      offerId: offered.data.offerId,
      ...terms,
    });
    assertAdmitted(accepted, false, 'loan.acceptOffer');
    await dateLoan(city, accepted.data.loanId, PLEDGE_TERM_DAYS, now);
    finance.pledgedLoans += 1;
    finance.pledgedOboles += offer.principal;
    await syncLoans(city, house);
    return;
  }
}

/** Prêts du temple d'un monde, d'après la table des prêts : principal encore dû (robinet) et intérêts payés (puits). */
export async function templeBalance(city: City) {
  const { rows } = await sql<{ lent: string; interest: string }>`select
      coalesce(sum(principal - principal_repaid), 0) as lent, coalesce(sum(interest_repaid), 0) as interest
    from game.loans where world_id = ${city.worldId} and lender = 'temple'`.execute(city.db);
  return { lent: Number(rows[0]?.lent ?? 0), interest: Number(rows[0]?.interest ?? 0) };
}

/** Part de la valeur de référence de la cargaison qu'un prêt maritime avance (points de base). */
const BOTTOMRY_LOAN_TO_VALUE_BPS = 5_000;
/** Durée d'un prêt maritime, en jours de jeu : le voyage le plus long du banc arrive dans la journée. */
const BOTTOMRY_TERM_DAYS = 1;

/**
 * Prêt maritime qu'une banque offre pour le voyage de `shipId` de `from` à `to` (#764) : la moitié de la valeur de
 * référence de la cargaison, au plus ce que la banque peut prêter, au taux le plus haut qu'elle admet (c'est
 * l'assurance du jeu, 5.4). Rien sans banque d'une autre maison, sans cargaison ou sans de quoi prêter.
 */
export async function offerBottomry(
  city: City,
  carrier: Seller,
  voyage: { shipId: string; fromCityId: string; toCityId: string; cargoValue: number },
  finance: Finance,
) {
  const rules = config.banks;
  if (!rules) return undefined;
  for (const bank of finance.banks.filter((each) => each.houseId !== carrier.houseId)) {
    const principal = Math.min(
      Math.floor((voyage.cargoValue * BOTTOMRY_LOAN_TO_VALUE_BPS) / 10_000),
      await lendableOf(city, bank, rules),
    );
    if (principal <= 0) continue;
    const terms = {
      principal,
      rateBps: rules.loanRateBps.max,
      termDays: BOTTOMRY_TERM_DAYS,
    };
    const offered = await city.send(bank.user, 'bank.offerLoan', {
      borrowerHouseId: carrier.houseId,
      ...terms,
      collateral: {
        kind: 'voyage',
        shipId: voyage.shipId,
        fromCityId: voyage.fromCityId,
        toCityId: voyage.toCityId,
      },
    });
    assertAdmitted(offered, false, 'bank.offerLoan');
    return { offerId: offered.data.offerId as string, ...terms };
  }
  return undefined;
}

/** Voyages perdus en mer, prêts maritimes et escortes d'un monde, d'après les tables (#764). */
export async function seaBalance(city: City) {
  const { rows } = await sql<
    Record<'lost' | 'expectedLost' | 'bottomry' | 'cancelled' | 'writtenOff' | 'escorts', string>
  >`select
      (select count(distinct voyage_id) from game.stock_ledger
        where world_id = ${city.worldId} and to_system = 'lost_at_sea') as lost,
      (select coalesce(sum(v.loss_risk_bps), 0) / 10000.0 from game.voyages v
        where v.world_id = ${city.worldId} and exists
          (select 1 from game.voyage_cargo c where c.voyage_id = v.id)) as "expectedLost",
      (select count(*) from game.loans where world_id = ${city.worldId} and voyage_id is not null) as bottomry,
      (select count(*) from game.loan_cancellations where world_id = ${city.worldId}) as cancelled,
      (select coalesce(sum(written_off), 0) from game.loans
        where world_id = ${city.worldId} and voyage_id is not null) as "writtenOff",
      (select count(*) from game.voyages
        where world_id = ${city.worldId} and escorted_voyage_id is not null) as escorts`.execute(
    city.db,
  );
  const row = rows[0];
  return {
    lost: Number(row?.lost ?? 0),
    /** Voyages que les risques des voyages chargés font attendre perdus : l'exposition, que le tirage réalise ou non. */
    expectedLost: Number(row?.expectedLost ?? 0),
    bottomry: Number(row?.bottomry ?? 0),
    cancelled: Number(row?.cancelled ?? 0),
    writtenOff: Number(row?.writtenOff ?? 0),
    escorts: Number(row?.escorts ?? 0),
  };
}

/**
 * Voyages dont la cargaison s'est perdue en mer : cité de départ et cité d'arrivée (identifiants de la configuration),
 * jour du banc de l'arrivée prévue (#764), et valeur de la cargaison perdue au prix de référence, en oboles (#1244). Le
 * banc n'exige pas la couverture des cités qu'une perte prive d'une livraison ces jours-là (`excusedByLoss`), et ne
 * compte pas la cargaison perdue dans la fortune de négoce des armateurs (`carrierWorthPerDay`).
 */
export async function lostArrivals(city: City) {
  const { rows } = await sql<{
    voyage_id: string;
    from_slug: string;
    to_slug: string;
    arrives_at: Date;
    good_id: string;
    quantity: string;
  }>`select v.id as voyage_id, f.slug as from_slug, c.slug as to_slug, v.arrives_at, s.good_id, s.quantity
    from game.stock_ledger s join game.voyages v on v.id = s.voyage_id
      join game.cities c on c.id = v.to_city_id join game.cities f on f.id = v.from_city_id
    where v.world_id = ${city.worldId} and s.to_system = 'lost_at_sea'`.execute(city.db);
  const lost = new Map<string, { from: string; slug: string; day: number; oboles: number }>();
  for (const row of rows) {
    const voyage = lost.get(row.voyage_id) ?? {
      from: row.from_slug,
      slug: row.to_slug,
      day: gameDayAt(row.arrives_at, config.clock) - city.firstDay,
      oboles: 0,
    };
    voyage.oboles += Number(row.quantity) * referenceOf(row.good_id);
    lost.set(row.voyage_id, voyage);
  }
  return [...lost.values()];
}
