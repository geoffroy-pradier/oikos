import { randomUUID } from 'node:crypto';
import {
  createConfigLoader,
  ensureInitialConfig,
  INITIAL_CONFIG,
  type GameConfig,
} from '@oikos/config';
import { createDb, serviceRoleUrl } from '@oikos/db';
import { cancelLockedOrders, lockAgora } from '@oikos/operations';
import { dailyCloseAt, gameDayAt } from '@oikos/sim';
import { sql } from 'kysely';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { runDailyClose } from '../close';
import { liturgyEvasion, liturgyLevy } from './liturgy-settlement';

// Prélèvement d'office et séquestre, contre Supabase local. Depuis #1029, une trésorerie qui ne couvre pas le dû y voit
// d'abord revenir le séquestre de ses ordres d'achat ouverts, les plus récents d'abord, annulés en entier jusqu'à
// couvrir le manque ; une trésorerie qui le couvre laisse ses ordres ouverts.
const DATABASE_URL =
  process.env['DATABASE_URL'] ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const db = createDb(serviceRoleUrl(DATABASE_URL));
const owner = createDb(DATABASE_URL);
const initial = INITIAL_CONFIG as GameConfig;
const clock = { tickMinutes: 10, dailyCloseHour: 4, timezone: 'Europe/Paris', seasonDays: 7 };
const DUE_DAY = gameDayAt(new Date(), clock) - 5;
let loaded: Awaited<ReturnType<ReturnType<typeof createConfigLoader>['at']>>;

beforeAll(async () => {
  await ensureInitialConfig(db, INITIAL_CONFIG);
  loaded = await createConfigLoader(db).at(new Date());
});
afterAll(() => Promise.all([db.destroy(), owner.destroy()]));

/**
 * Une maison à sa liturgie échue de `due` oboles, de trésorerie `treasury` et dont les ordres d'achat ouverts, du plus
 * ancien au plus récent, tiennent chacun `escrows` oboles sous séquestre (un blé à ce prix : la base exige que le
 * séquestre soit celui des ordres).
 */
async function newHouse(treasury: number, escrows: number[], due: number) {
  const escrow = escrows.reduce((sum, oboles) => sum + oboles, 0);
  // Identifiants croissants : le plus récent des ordres est celui de plus grand identifiant (`uuid_v7`).
  const orderIds = escrows.map(() => randomUUID()).sort();
  const [worldId, cityId, houseId, user] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  await owner.transaction().execute(async (trx) => {
    for (const statement of [
      sql`insert into game.worlds (id, slug, name) values (${worldId}, ${`s-${worldId.slice(0, 12)}`}, 'Test')`,
      sql`insert into game.cities (id, world_id, slug, name) values (${cityId}, ${worldId}, 'c0', 'Cité')`,
      sql`insert into auth.users (id, email) values (${user}, ${`${user}@example.test`})`,
      sql`insert into game.houses (id, world_id, user_id, name, blazon) values (${houseId}, ${worldId}, ${user}, 'Maison', '{}')`,
      sql`insert into game.citizenships (house_id, city_id) values (${houseId}, ${cityId})`,
      sql`insert into game.accounts (world_id, kind, house_id) values (${worldId}, 'house', ${houseId}), (${worldId}, 'escrow', ${houseId})`,
      // Les ordres de la maison : des achats de blé dont le reste à payer est son séquestre, un à un.
      ...escrows.map(
        (
          price,
          index,
        ) => sql`insert into game.orders (id, world_id, city_id, house_id, good_id, side, price, quantity,
          remaining) values (${orderIds[index]}, ${worldId}, ${cityId}, ${houseId}, 'wheat', 'buy', ${price}, 1, 1)`,
      ),
      // Dotation de la trésorerie et du séquestre, par le robinet de départ puis la retenue de l'ordre.
      sql`with e as (insert into game.ledger_entries (world_id, kind, meta)
          values (${worldId}, 'house.starting_grant', jsonb_build_object('houseId', ${houseId}::text)) returning id)
        insert into game.ledger_lines (entry_id, account_id, amount)
        select e.id, a.id, case when a.kind = 'house' then ${treasury + escrow}::bigint else ${-(treasury + escrow)}::bigint end
        from e join game.accounts a on a.world_id = ${worldId}
          and ((a.kind = 'house' and a.house_id = ${houseId}) or a.system_key = 'faucet_starting_grant')`,
      sql`with e as (insert into game.ledger_entries (world_id, kind, meta)
          values (${worldId}, 'market.escrow_hold', '{}') returning id)
        insert into game.ledger_lines (entry_id, account_id, amount)
        select e.id, a.id, case a.kind when 'escrow' then ${escrow}::bigint else ${-escrow}::bigint end
        from e join game.accounts a on a.world_id = ${worldId} and a.house_id = ${houseId} and a.kind in ('house', 'escrow')`,
      sql`set local session_replication_role = replica`,
      sql`insert into game.liturgies (world_id, city_id, house_id, season, genre, due, designated_day, due_day, due_at)
        values (${worldId}, ${cityId}, ${houseId}, 0, 'festival', ${due}, ${DUE_DAY - 3}, ${DUE_DAY},
          ${dailyCloseAt(DUE_DAY, clock)})`,
    ])
      await statement.execute(trx);
  });
  return { worldId, houseId };
}

const close = (worldId: string) =>
  runDailyClose(db, {
    worldId,
    gameDay: DUE_DAY,
    closeAt: dailyCloseAt(DUE_DAY, clock),
    config: { at: async () => ({ ...loaded, config: { ...initial, clock } }) },
    steps: [liturgyEvasion, liturgyLevy],
    now: new Date(),
  });

const holdingsOf = async (houseId: string) => {
  const { rows } = await sql<{
    kind: string;
    balance: string;
  }>`select kind, balance from game.accounts
    where house_id = ${houseId} and kind in ('house', 'escrow') order by kind`.execute(db);
  return Object.fromEntries(rows.map((row) => [row.kind, Number(row.balance)]));
};
const levyOf = async (worldId: string) => {
  const { rows } = await sql<{
    status: string;
    paid: string;
  }>`select status, paid from game.liturgies
    where world_id = ${worldId}`.execute(db);
  return rows.map((row) => [row.status, Number(row.paid)]);
};
/** Le puits des liturgies du monde et ses écritures `liturgy.levy`. */
const sinkOf = async (worldId: string) => {
  const { rows } = await sql<{
    balance: string;
    levies: number;
  }>`select a.balance,
      (select count(*)::int from game.ledger_entries e where e.world_id = a.world_id and e.kind = 'liturgy.levy') as levies
    from game.accounts a where a.world_id = ${worldId} and a.system_key = 'sink_liturgies'`.execute(
    db,
  );
  return rows.map((row) => ({ balance: Number(row.balance), levies: row.levies }));
};

/** Prix et état des ordres de la maison, du plus ancien au plus récent. */
const ordersOf = async (houseId: string) =>
  (
    await sql<{ s: string }>`select price || ':' || status as s from game.orders
      where house_id = ${houseId} order by id`.execute(db)
  ).rows.map((row) => row.s);

it('une trésorerie qui couvre le dû laisse le séquestre et les ordres ouverts', async () => {
  // Trésorerie de 900 et séquestre de 700 pour 500 dus : 500 pris sur la trésorerie, le séquestre reste à 700.
  const covered = await newHouse(900, [700], 500);
  expect(await holdingsOf(covered.houseId)).toEqual({ house: 900, escrow: 700 });
  expect((await close(covered.worldId)).summary).toMatchObject({
    liturgyLevy: { levied: 1, leviedOboles: 500, partial: 0, drawnOboles: 0 },
  });
  expect(await holdingsOf(covered.houseId)).toEqual({ house: 400, escrow: 700 });
  expect(await levyOf(covered.worldId)).toEqual([['levied', 500]]);
  expect(await sinkOf(covered.worldId)).toEqual([{ balance: 500, levies: 1 }]);
  expect(await ordersOf(covered.houseId)).toEqual(['700:open']);
});

it('une trésorerie courte : les ordres les plus récents annulés jusqu’à couvrir le manque, le dû entier pris (#1029)', async () => {
  // Trésorerie de 100, ordres de 400, 150 et 300 du plus ancien au plus récent, 500 dus : il manque 400. Les ordres de
  // 300 puis 150 sont annulés (450 rendus), celui de 400 reste ouvert ; 550 en trésorerie, 500 prélevés, 50 restent.
  const { worldId, houseId } = await newHouse(100, [400, 150, 300], 500);
  expect((await close(worldId)).summary).toMatchObject({
    liturgyLevy: { levied: 1, leviedOboles: 500, partial: 0, drawnOboles: 450 },
  });
  expect(await holdingsOf(houseId)).toEqual({ house: 50, escrow: 400 });
  expect(await ordersOf(houseId)).toEqual(['400:open', '150:cancelled', '300:cancelled']);
  expect(await levyOf(worldId)).toEqual([['levied', 500]]);
  expect(await sinkOf(worldId)).toEqual([{ balance: 500, levies: 1 }]);
  // Un `OrderCancelled` par ordre annulé, et le séquestre rendu par une seule écriture nommant sa cause.
  const { rows } = await sql<{
    type: string;
    n: number;
  }>`select type, count(*)::int as n from game.domain_events
    where payload->>'houseId' = ${houseId} and type in ('OrderCancelled', 'LiturgyLevied') group by type order by type`.execute(
    db,
  );
  expect(rows).toEqual([
    { type: 'LiturgyLevied', n: 1 },
    { type: 'OrderCancelled', n: 2 },
  ]);
  const release = await sql<{ meta: Record<string, unknown> }>`select meta from game.ledger_entries
    where world_id = ${worldId} and kind = 'market.escrow_release'`.execute(db);
  expect(release.rows).toEqual([{ meta: { houseId, cause: 'liturgy.levy' } }]);
});

it('un séquestre qui ne suffit pas : tous les ordres annulés, tout pris, sans dette ni solde négatif', async () => {
  // Trésorerie de 100 et séquestre de 200 pour 500 dus : 300 prélevés, trésorerie et séquestre vides, 200 abandonnés.
  const { worldId, houseId } = await newHouse(100, [200], 500);
  expect((await close(worldId)).summary).toMatchObject({
    liturgyLevy: { levied: 1, leviedOboles: 300, partial: 1, drawnOboles: 200 },
  });
  expect(await holdingsOf(houseId)).toEqual({ house: 0, escrow: 0 });
  expect(await ordersOf(houseId)).toEqual(['200:cancelled']);
  expect(await levyOf(worldId)).toEqual([['levied', 300]]);
  // Rejouée, la clôture ne joue rien : rien n'est annulé ni prélevé deux fois.
  expect((await close(worldId)).status).toBe('skipped');
  expect(await sinkOf(worldId)).toEqual([{ balance: 300, levies: 1 }]);
});

it('une annulation entrée la première tient l’agora : la clôture l’attend, ne retrouve plus l’ordre, ne rend rien deux fois', async () => {
  // Trésorerie de 100, ordre de 700, 500 dus. Une annulation, qui prend l'agora puis l'ordre comme `market.cancelOrder`
  // depuis #1029, annule l'ordre et reste ouverte : la clôture attend l'agora, puis trouve 800 en trésorerie, aucun
  // ordre ouvert, et prend 500 sans rien rendre. Le cas inverse, la clôture entrée la première, est dans `apps/api`.
  const { worldId, houseId } = await newHouse(100, [700], 500);
  const trx = await db.startTransaction().execute();
  await lockAgora(trx, worldId);
  const orders = await trx
    .selectFrom('game.orders')
    .select(['id', 'world_id', 'house_id', 'city_id', 'good_id', 'side', 'price', 'remaining'])
    .where('house_id', '=', houseId)
    .forUpdate()
    .execute();
  await cancelLockedOrders(
    trx,
    orders,
    () => undefined,
    () => ({ houseId }),
  );
  const closing = close(worldId);
  for (let attempt = 0; ; attempt += 1) {
    const { rows } = await sql<{
      n: number;
    }>`select count(*)::int as n from pg_locks where locktype = 'advisory' and not granted
      and objid = (hashtextextended(${`market:${worldId}`}, 0) & 4294967295)::oid`.execute(owner);
    if ((rows[0]?.n ?? 0) > 0) break;
    if (attempt > 200) throw new Error('the close is not waiting');
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  await trx.commit().execute();
  expect((await closing).summary).toMatchObject({
    liturgyLevy: { levied: 1, leviedOboles: 500, partial: 0, drawnOboles: 0 },
  });
  expect(await holdingsOf(houseId)).toEqual({ house: 300, escrow: 0 });
  expect(await ordersOf(houseId)).toEqual(['700:cancelled']);
  const { rows } = await sql<{ n: number }>`select count(*)::int as n from game.ledger_entries
    where world_id = ${worldId} and kind = 'market.escrow_release'`.execute(db);
  expect(rows).toEqual([{ n: 1 }]);
});
