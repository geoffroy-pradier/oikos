import { randomUUID } from 'node:crypto';
import {
  createConfigLoader,
  ensureInitialConfig,
  INITIAL_CONFIG,
  type GameConfig,
} from '@oikos/config';
import { createRng, dailyCloseAt, gameDayAt, tickIndexAt } from '@oikos/sim';
import { sql } from 'kysely';
import { runDailyClose } from '../close';
import { neutralEconomy } from '../neutral.integration-fixtures';
import type { TickStep } from '../tick';
import { loanCollection, loanDefaultLocks } from './loan-collection';
import { voyageArrivals } from './voyage-arrivals';
import {
  db,
  newWorld,
  owner,
  TICK_MINUTES,
  type World,
} from './voyage-arrivals.integration-fixtures';

// Jeux d'essai des prêts maritimes (#731), posés par le propriétaire de la base ; un monde par test.
export { db, owner };
const initial = neutralEconomy(INITIAL_CONFIG as GameConfig);
let loaded: Awaited<ReturnType<ReturnType<typeof createConfigLoader>['at']>>;
let clock = initial.clock;
let TODAY = 0;
/** Jour de jeu présent, à l'horloge de la base (après `setup`). */
export const today = () => TODAY;
export const LOSS = 40;
/** Configuration initiale dans la base et son horloge, qui date les prêts (`beforeAll`). */
export async function setup() {
  await ensureInitialConfig(db, INITIAL_CONFIG);
  loaded = await createConfigLoader(db).at(new Date());
  const { rows } = await sql<{ hour: number; timezone: string }>`select daily_close_hour as hour,
    timezone from game.clock_rules()`.execute(owner);
  clock = { ...clock, dailyCloseHour: rows[0]?.hour ?? 0, timezone: rows[0]?.timezone ?? 'UTC' };
  TODAY = gameDayAt(new Date(), clock);
}

/** Verse (ou retire, négatif) des oboles à la trésorerie d'une maison depuis le robinet de départ. */
export const credit = (worldId: string, houseId: string, oboles: number) =>
  sql`with entry as (insert into game.ledger_entries (world_id, kind) values (${worldId}, 'test.seed') returning id)
    insert into game.ledger_lines (entry_id, account_id, amount)
    select entry.id, a.id, case when a.kind = 'house' then ${oboles}::bigint else -${oboles}::bigint end
    from entry, game.accounts a where a.world_id = ${worldId}
      and ((a.kind = 'house' and a.house_id = ${houseId}) or a.system_key = 'faucet_starting_grant')`.execute(
    owner,
  );
type Row = { s: string };
export const one = async (query: ReturnType<typeof sql<Row>>) =>
  (await query.execute(owner)).rows[0]?.s;

/**
 * Une banque (5 000 au coffre) et un armateur qui emprunte 1 000 (100 de prime) sur le voyage de son caboteur vers Elaia,
 * comme l'écrit `voyage.depart`, avec `cargo` blés au risque `lossRiskBps` ; trésorerie mise à `treasury`. Gardes
 * levées, le voyage est antidaté pour arriver à `arrivesAt`, et le prêt échu depuis trois jours si `aged`.
 */
export async function newVoyage(options: {
  treasury: number;
  arrivesAt: Date;
  cargo?: number;
  lossRiskBps?: number;
  aged?: boolean;
}) {
  const world = await newWorld();
  const { worldId, kalliste, elaia } = world;
  const [banker, borrower] = [randomUUID(), randomUUID()];
  await owner.transaction().execute(async (trx) => {
    for (const statement of [
      sql`insert into auth.users (id, email) select u, u || '@example.test' from unnest(${[banker, borrower]}::uuid[]) u`,
      sql`insert into game.houses (id, world_id, user_id, name, blazon) select h, ${worldId}, h, 'Maison ' || chr(96 + n::int),
        '{}' from unnest(${[banker, borrower]}::uuid[]) with ordinality v (h, n)`,
      sql`insert into game.citizenships (house_id, city_id) select h, ${kalliste} from unnest(${[banker, borrower]}::uuid[]) h`,
      sql`insert into game.accounts (world_id, kind, house_id) select ${worldId}, 'house', h
        from unnest(${[banker, borrower]}::uuid[]) h`,
      sql`insert into game.banks (world_id, city_id, house_id, name, deposit_rate_bps, loan_rate_bps, charter_fee)
        values (${worldId}, ${kalliste}, ${banker}, 'Trapeza Agora', 0, 0, 0)`,
      sql`insert into game.ships (world_id, house_id, class_id, docked_city_id) values (${worldId}, ${borrower}, 'coaster', ${kalliste})`,
      sql`insert into game.inventories (world_id, house_id, city_id, good_id) values (${worldId}, ${borrower}, ${kalliste}, 'wheat')`,
      sql`insert into game.stock_ledger (world_id, good_id, quantity, from_system, to_inventory_id, kind)
        select ${worldId}, 'wheat', 100, 'production', id, 'test' from game.inventories where house_id = ${borrower}`,
    ])
      await statement.execute(trx);
  });
  await credit(worldId, banker, 5_000);
  const bankId =
    (await one(sql`select id::text as s from game.banks where house_id = ${banker}`)) ?? '';
  const shipId =
    (await one(sql`select id::text as s from game.ships where house_id = ${borrower}`)) ?? '';
  const cargo = options.cargo ?? 10;
  const voyageId = await owner.transaction().execute(async (trx) => {
    const move = (kind: string, from: string, to: string, amount: number) =>
      sql<Row>`with entry as (insert into game.ledger_entries (world_id, kind, meta)
          values (${worldId}, ${kind}, ${JSON.stringify({ bankId })}) returning id)
        insert into game.ledger_lines (entry_id, account_id, amount)
        select entry.id, a.id, case when ${to === 'vault'} = (a.bank_id is not null) then ${amount}::bigint else -${amount}::bigint end
        from entry, game.accounts a
        where a.bank_id = ${bankId} or (a.kind = 'house' and a.house_id = ${from === 'vault' ? to : from})
        returning entry_id::text as s`.execute(trx);
    await move('bank.capital_in', banker, 'vault', 5_000);
    const offerId = (
      await sql<Row>`insert into game.bank_loan_offers (world_id, bank_id, borrower_house_id, principal,
          rate_bps, term_days, collateral_kind, collateral_ship_id, collateral_city_id, collateral_to_city_id)
        values (${worldId}, ${bankId}, ${borrower}, 1000, 36500, 10, 'voyage', ${shipId}, ${kalliste}, ${elaia})
        returning id::text as s`.execute(trx)
    ).rows[0]?.s;
    const voyage = (
      await sql<Row>`insert into game.voyages (world_id, house_id, ship_id, from_city_id, to_city_id,
          arrives_at, loss_risk_bps)
        values (${worldId}, ${borrower}, ${shipId}, ${kalliste}, ${elaia}, now() + interval '1 hour', ${options.lossRiskBps ?? 0})
        returning id::text as s`.execute(trx)
    ).rows[0]?.s;
    if (cargo > 0) {
      await sql`insert into game.voyage_cargo (voyage_id, world_id, good_id, quantity)
        values (${voyage}, ${worldId}, 'wheat', ${cargo})`.execute(trx);
      await sql`insert into game.stock_ledger (world_id, good_id, quantity, from_inventory_id, to_system, kind, voyage_id)
        select ${worldId}, 'wheat', ${cargo}, id, 'in_transit', 'voyage.departure', ${voyage}
        from game.inventories where house_id = ${borrower}`.execute(trx);
    }
    await sql`update game.ships set docked_city_id = null where id = ${shipId}`.execute(trx);
    const entry = (await move('bank.loan_disburse', 'vault', borrower, 1_000)).rows[0]?.s;
    await sql`insert into game.loans (world_id, lender, borrower_house_id, principal, rate_bps, term_days, interest,
        borrowed_day, due_day, due_at, disbursement_entry_id, bank_id, offer_id, voyage_id)
      values (${worldId}, 'bank', ${borrower}, 1000, 36500, 10, 100, ${TODAY}, ${TODAY + 10},
        ${dailyCloseAt(TODAY + 10, clock)}, ${entry}, ${bankId}, ${offerId}, ${voyage})`.execute(
      trx,
    );
    return voyage ?? '';
  });
  if (options.treasury !== 1_000) await credit(worldId, borrower, options.treasury - 1_000);
  await owner.transaction().execute(async (trx) => {
    await sql`set local session_replication_role = replica`.execute(trx);
    await sql`update game.voyages set departed_at = ${options.arrivesAt}::timestamptz - interval '1 hour',
      arrives_at = ${options.arrivesAt} where id = ${voyageId}`.execute(trx);
    if (options.aged)
      await sql`update game.loans set borrowed_day = borrowed_day - 13, due_day = due_day - 13,
          due_at = ${dailyCloseAt(TODAY - 3, clock)}, created_at = created_at - interval '14 days'
        where world_id = ${worldId}`.execute(trx);
  });
  return { world, bankId, borrower, voyageId };
}

/** Les étapes de l'arrivée `steps`, dans une transaction, comme le tick de l'instant `scheduledAt`. */
export const arrive = (
  world: World,
  scheduledAt: Date,
  steps: readonly TickStep[] = [voyageArrivals],
) =>
  db.transaction().execute(async (trx) => {
    const context = {
      trx,
      worldId: world.worldId,
      index: tickIndexAt(scheduledAt, TICK_MINUTES),
      scheduledAt,
      config: INITIAL_CONFIG as GameConfig,
      rng: createRng('0'),
      dailyClose: false,
      seasonSwitch: false,
      catchUp: false,
    };
    let summary: Record<string, unknown> = {};
    for (const step of steps) summary = await step.run(context);
    return summary;
  });
export const close = (worldId: string, gameDay: number) =>
  runDailyClose(db, {
    worldId,
    gameDay,
    closeAt: dailyCloseAt(gameDay, clock),
    config: {
      at: async () => {
        const config: GameConfig = { ...initial, clock };
        config.templeTreasury = {
          policyRateBps: 1_000,
          termDays: [7],
          principalCaps: [],
          defaultHonorLoss: LOSS,
          dishonorDays: 28,
        };
        config.honor = { min: -10_000, max: 10_000, changes: { archon_term: 0 } };
        return { ...loaded, config };
      },
    },
    steps: [loanDefaultLocks, loanCollection],
    now: new Date(),
  });
/** État du prêt, reste dû, remis, défaut ; trésorerie de l'emprunteur ; coffre. */
export const stateOf = (worldId: string) =>
  one(sql`select concat_ws(':', o.status, o.outstanding, o.written_off, coalesce(o.defaulted_day::text, '-'),
      (select balance from game.accounts where kind = 'house' and house_id = o.borrower_house_id),
      (select balance from game.accounts where bank_id = o.bank_id)) as s
    from game.loans o where o.world_id = ${worldId}`);
export const eventsOf = async (houseId: string, type: string) =>
  (
    await sql<{ payload: Record<string, unknown> }>`select payload from game.domain_events
      where type = ${type} and payload->>'houseId' = ${houseId} order by seq`.execute(owner)
  ).rows.map((row) => row.payload);
