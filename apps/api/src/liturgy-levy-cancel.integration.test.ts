import { randomUUID } from 'node:crypto';
import {
  createConfigLoader,
  ensureInitialConfig,
  INITIAL_CONFIG,
  type GameConfig,
} from '@oikos/config';
import { createDb, serviceRoleUrl } from '@oikos/db';
import { liturgyEvasion, liturgyLevy, runDailyClose, type CloseStep } from '@oikos/engine';
import { dailyCloseAt, gameDayAt } from '@oikos/sim';
import { sql } from 'kysely';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createApp } from './app';
import { unlimited } from './rate-limit';
import { createTelemetry } from './telemetry';
import { testConfig, testVerifier } from './test-config';

// Prélèvement d'office et annulation d'un ordre (#1029, relecture), contre Supabase local, sous la garde des conflits
// (#333) : la vraie commande `market.cancelOrder` envoyée pendant qu'une clôture tient la trésorerie de la maison
// désignée. La commande prend l'agora avant l'ordre : elle attend la clôture entière, qui peut ensuite verrouiller les
// ordres de la maison sans interblocage, et aucun conflit n'est rejoué.
const DATABASE_URL =
  process.env['DATABASE_URL'] ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const db = createDb(serviceRoleUrl(DATABASE_URL));
const owner = createDb(DATABASE_URL);
const app = createApp({
  db,
  telemetry: createTelemetry(db),
  verifyToken: testVerifier,
  rateLimiter: unlimited,
  loadConfig: testConfig,
});
const clock = { tickMinutes: 10, dailyCloseHour: 4, timezone: 'Europe/Paris', seasonDays: 7 };
const DUE_DAY = gameDayAt(new Date(), clock) - 5;
let loaded: Awaited<ReturnType<ReturnType<typeof createConfigLoader>['at']>>;
beforeAll(async () => {
  await ensureInitialConfig(db, INITIAL_CONFIG);
  loaded = await createConfigLoader(db).at(new Date());
});
afterAll(() => Promise.all([db.destroy(), owner.destroy()]));

it('une annulation envoyée pendant que la clôture tient la trésorerie l’attend : prélevée, rien rendu deux fois', async () => {
  // Trésorerie de 100, un achat de 700 sous séquestre, 500 dus à la clôture.
  const [worldId, cityId, houseId, user, orderId] = [1, 2, 3, 4, 5].map(() => randomUUID());
  await owner.transaction().execute(async (trx) => {
    for (const statement of [
      sql`insert into game.worlds (id, slug, name) values (${worldId}, ${`s-${worldId?.slice(0, 12)}`}, 'Test')`,
      sql`insert into game.cities (id, world_id, slug, name) values (${cityId}, ${worldId}, 'c0', 'Cité')`,
      sql`insert into auth.users (id, email) values (${user}, ${`${user}@example.test`})`,
      sql`insert into game.houses (id, world_id, user_id, name, blazon) values (${houseId}, ${worldId}, ${user}, 'Maison', '{}')`,
      sql`insert into game.citizenships (house_id, city_id) values (${houseId}, ${cityId})`,
      sql`insert into game.accounts (world_id, kind, house_id) values (${worldId}, 'house', ${houseId}), (${worldId}, 'escrow', ${houseId})`,
      sql`insert into game.orders (id, world_id, city_id, house_id, good_id, side, price, quantity, remaining)
        values (${orderId}, ${worldId}, ${cityId}, ${houseId}, 'wheat', 'buy', 700, 1, 1)`,
      sql`with e as (insert into game.ledger_entries (world_id, kind, meta)
          values (${worldId}, 'house.starting_grant', jsonb_build_object('houseId', ${houseId}::text)) returning id)
        insert into game.ledger_lines (entry_id, account_id, amount)
        select e.id, a.id, case when a.kind = 'house' then 800::bigint else -800::bigint end
        from e join game.accounts a on a.world_id = ${worldId}
          and ((a.kind = 'house' and a.house_id = ${houseId}) or a.system_key = 'faucet_starting_grant')`,
      sql`with e as (insert into game.ledger_entries (world_id, kind, meta) values (${worldId}, 'market.escrow_hold', '{}') returning id)
        insert into game.ledger_lines (entry_id, account_id, amount)
        select e.id, a.id, case a.kind when 'escrow' then 700::bigint else -700::bigint end
        from e join game.accounts a on a.world_id = ${worldId} and a.house_id = ${houseId} and a.kind in ('house', 'escrow')`,
      sql`set local session_replication_role = replica`,
      sql`insert into game.liturgies (world_id, city_id, house_id, season, genre, due, designated_day, due_day, due_at)
        values (${worldId}, ${cityId}, ${houseId}, 0, 'festival', 500, ${DUE_DAY - 3}, ${DUE_DAY}, ${dailyCloseAt(DUE_DAY, clock)})`,
    ])
      await statement.execute(trx);
  });
  // Une étape qui tient l'agora et la trésorerie, comme l'entretien, jusqu'à ce que la commande attende.
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => (release = resolve));
  let held: () => void = () => undefined;
  const holding = new Promise<void>((resolve) => (held = resolve));
  const upkeepLike: CloseStep = {
    name: 'upkeepLike',
    async run({ trx }) {
      await sql`select pg_advisory_xact_lock(hashtextextended(${`market:${worldId}`}, 0))`.execute(
        trx,
      );
      await trx
        .selectFrom('game.accounts')
        .select('id')
        .where('house_id', '=', houseId ?? '')
        .where('kind', '=', 'house')
        .forUpdate()
        .execute();
      held();
      await gate;
      return {};
    },
  };
  const closing = runDailyClose(db, {
    worldId: worldId ?? '',
    gameDay: DUE_DAY,
    closeAt: dailyCloseAt(DUE_DAY, clock),
    config: {
      at: async () => ({ ...loaded, config: { ...(INITIAL_CONFIG as GameConfig), clock } }),
    },
    steps: [liturgyEvasion, upkeepLike, liturgyLevy],
    now: new Date(),
  });
  await holding;
  const cancelling = app.request('/api/commands/market.cancelOrder', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${user}`,
      'Idempotency-Key': randomUUID(),
    },
    body: JSON.stringify({ orderId }),
  });
  // La commande attend l'agora de la clôture, avant tout verrou d'ordre ; la clôture est relâchée quoi qu'il arrive.
  try {
    for (let attempt = 0; ; attempt += 1) {
      const { rows } = await sql<{ n: number }>`select count(*)::int as n from pg_locks
        where locktype = 'advisory' and not granted
          and objid = (hashtextextended(${`market:${worldId}`}, 0) & 4294967295)::oid`.execute(
        owner,
      );
      if ((rows[0]?.n ?? 0) > 0) break;
      if (attempt > 200) throw new Error('the command is not waiting for the agora');
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  } finally {
    release();
  }
  const outcome = await closing;
  expect(outcome.status).toBe('done');
  // La clôture a repris le séquestre en annulant l'ordre (#1029) : la commande, servie après elle, ne rend rien.
  expect(outcome.summary['liturgyLevy']).toEqual({
    levied: 1,
    leviedOboles: 500,
    partial: 0,
    drawnOboles: 700,
  });
  const reply = (await (await cancelling).json()) as { ok: boolean; error?: { code: string } };
  expect(reply).toMatchObject({ ok: false, error: { code: 'ORDER_NOT_OPEN' } });
  const { rows } = await sql<{ s: string }>`select
      (select string_agg(status || ':' || paid, ' ') from game.liturgies where world_id = ${worldId}) || ' '
      || (select count(*) from game.ledger_entries where world_id = ${worldId} and kind = 'market.escrow_release')
      || ' ' || (select balance from game.accounts where house_id = ${houseId} and kind = 'house') as s`.execute(
    owner,
  );
  expect(rows[0]?.s).toBe('levied:500 1 300');
}, 30_000);
