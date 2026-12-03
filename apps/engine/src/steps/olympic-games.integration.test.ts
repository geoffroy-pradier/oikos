import { randomUUID } from 'node:crypto';
import {
  createConfigLoader,
  ensureInitialConfig,
  GAMES_EVENTS as CONFIG_EVENTS,
  INITIAL_CONFIG,
  type GameConfig,
} from '@oikos/config';
import { GAMES_EVENTS } from '@oikos/contracts';
import { createDb, serviceRoleUrl } from '@oikos/db';
import { dailyCloseAt, gameDayAt, olympiadGameDays, olympiadOfGameDay } from '@oikos/sim';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runDailyClose, type CloseStep } from '../close';
import { gamesStanding } from './games-standing';
import { olympicGames } from './olympic-games';

// Jeux de l'Olympiade (#748), contre Supabase local. Chaque test a son monde. L'Olympiade conclue (`OLYMPIAD`) est
// l'avant-dernière avant celle en cours, et la clôture jouée (`FIRST`) la première de la suivante, toute passée : le
// test ne dépend pas du jour où il tourne, premier jour d'une Olympiade compris.
const DATABASE_URL =
  process.env['DATABASE_URL'] ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const db = createDb(serviceRoleUrl(DATABASE_URL));
const owner = createDb(DATABASE_URL);
const initial = INITIAL_CONFIG as GameConfig;
const clock = initial.clock;
const DAYS = 112;
const OLYMPIAD = olympiadOfGameDay(gameDayAt(new Date(), clock), DAYS) - 2;
const PAST = olympiadGameDays(OLYMPIAD, DAYS);
const OLDER = olympiadGameDays(OLYMPIAD - 1, DAYS);
const FIRST = PAST.last + 1;
type Rules = NonNullable<GameConfig['games']>;
const RULES: Rules = {
  olympiadDays: DAYS,
  events: [
    {
      id: 'operating_result',
      ranks: [
        { rewardOboles: 500, title: 'victor' },
        { rewardOboles: 200, title: null },
      ],
    },
    { id: 'sea_hours', ranks: [{ rewardOboles: 0, title: 'victor' }] },
  ],
};
let loaded: Awaited<ReturnType<ReturnType<typeof createConfigLoader>['at']>>;
const close = (
  worldId: string,
  gameDay: number,
  games: Rules | null = RULES,
  steps: CloseStep[] = [olympicGames],
) =>
  runDailyClose(db, {
    worldId,
    gameDay,
    closeAt: dailyCloseAt(gameDay, clock),
    config: {
      at: async () => {
        const config: GameConfig = { ...initial };
        if (games) config.games = games;
        else delete config.games;
        return { ...loaded, config };
      },
    },
    steps,
    now: new Date(),
  });

beforeAll(async () => {
  await ensureInitialConfig(db, INITIAL_CONFIG);
  loaded = await createConfigLoader(db).at(new Date());
});
afterAll(() => Promise.all([db.destroy(), owner.destroy()]));

/** Midi, heure de la clôture plus huit heures, du jour de jeu `day` : loin des bornes, quelle que soit l'horloge lue. */
const noon = (day: number) => new Date(dailyCloseAt(day, clock).getTime() + 8 * 3_600_000);
/**
 * Un monde : ses maisons (fondées `age` jours plus tôt), leurs ventes aux PNJ datées dans l'Olympiade passée (`sales`)
 * dans la précédente (`older`) ou dans la suivante (`late`), leurs heures de mer arrivées dans l'Olympiade conclue, et
 * la clôture du jour `previousClose` (son dernier, par défaut) : la clôture du jour `FIRST` est la première qui suit.
 */
async function newWorld(
  houses: {
    age: number;
    sales: number;
    late?: number;
    older?: number;
    npc?: boolean;
    banned?: boolean;
    seaHours?: number;
  }[],
  previousClose: number | null = PAST.last,
) {
  const worldId = randomUUID();
  const [cityId, otherId] = [randomUUID(), randomUUID()];
  const ids = houses.map(() => randomUUID());
  await owner.transaction().execute(async (trx) => {
    await sql`insert into game.worlds (id, slug, name) values (${worldId}, ${`j-${worldId.slice(0, 12)}`}, 'Jeux')`.execute(
      trx,
    );
    for (const [index, city] of [cityId, otherId].entries())
      await sql`insert into game.cities (id, world_id, slug, name) values (${city}, ${worldId}, ${`c${index}`}, 'Cité')`.execute(
        trx,
      );
    const [author, validator] = [randomUUID(), randomUUID()];
    for (const moderator of [author, validator])
      await sql`insert into auth.users (id, email) values (${moderator}, ${`${moderator}@example.test`})`.execute(
        trx,
      );
    await sql`alter table game.ships disable trigger ships_guard`.execute(trx);
    await sql`alter table game.voyages disable trigger voyages_guard, disable trigger voyages_settled`.execute(
      trx,
    );
    for (const [index, house] of houses.entries()) {
      const [id, user] = [ids[index] ?? '', randomUUID()];
      await sql`insert into auth.users (id, email) values (${user}, ${`${user}@example.test`})`.execute(
        trx,
      );
      await sql`insert into game.houses (id, world_id, user_id, name, blazon, kind, created_at)
        values (${id}, ${worldId}, ${house.npc ? null : user}, ${`Maison ${String.fromCharCode(97 + index)}`}, '{}',
                ${house.npc ? 'npc' : 'player'}, now() - ${house.age} * interval '1 day')`.execute(
        trx,
      );
      await sql`insert into game.accounts (world_id, kind, house_id) values (${worldId}, 'house', ${id})`.execute(
        trx,
      );
      for (const [oboles, day] of [
        [house.sales, PAST.first + 10],
        [house.late ?? 0, FIRST],
        [house.older ?? 0, OLDER.first + 10],
      ] as const) {
        if (oboles === 0) continue;
        const { rows } = await sql<{
          id: string;
        }>`insert into game.ledger_entries (world_id, kind, created_at)
          values (${worldId}, 'npc.purchase', ${noon(day)}) returning id`.execute(trx);
        await sql`insert into game.ledger_lines (entry_id, account_id, amount)
          select ${rows[0]?.id}, id, case when system_key is null then ${oboles}::bigint else ${-oboles}::bigint end
          from game.accounts where (house_id = ${id} and kind = 'house')
            or (world_id = ${worldId} and system_key = 'faucet_npc_purchases')`.execute(trx);
      }
      if (house.seaHours) {
        const ship = randomUUID();
        await sql`insert into game.ships (id, world_id, house_id, class_id) values (${ship}, ${worldId}, ${id}, 'coaster')`.execute(
          trx,
        );
        await sql`insert into game.voyages (world_id, house_id, ship_id, from_city_id, to_city_id, departed_at,
            arrives_at, arrived_at)
          select ${worldId}, ${id}, ${ship}, ${cityId}, ${otherId}, a - make_interval(hours => ${house.seaHours}), a, a
          from (select ${noon(PAST.first + 20)}::timestamptz as a) x`.execute(trx);
      }
      if (house.banned)
        await sql`insert into admin.sanctions (user_id, kind, reason, author_id, validated_by)
          values (${user}, 'ban', 'Fraude', ${author}, ${validator})`.execute(trx);
    }
    await sql`alter table game.ships enable trigger ships_guard`.execute(trx);
    await sql`alter table game.voyages enable trigger voyages_guard, enable trigger voyages_settled`.execute(
      trx,
    );
    if (previousClose !== null)
      await sql`insert into game.daily_closes (world_id, game_day, close_at, config_version_id)
        values (${worldId}, ${previousClose}, ${dailyCloseAt(previousClose, clock)}, ${loaded.id})`.execute(
        trx,
      );
  });
  return { worldId, ids };
}

const resultsOf = async (worldId: string, olympiad = OLYMPIAD) =>
  (
    await sql<{
      event: string;
      rank: number;
      house_id: string;
      reward: string;
      title: string | null;
      paid: string;
    }>`
      select r.event, r.rank, r.house_id, r.reward::text, t.title,
             coalesce((select string_agg(l.amount::text, ' ' order by l.amount) from game.ledger_lines l
                       where l.entry_id = r.ledger_entry_id), '') as paid
      from game.games_results r left join game.titles t on t.result_id = r.id
      where r.world_id = ${worldId} and r.olympiad = ${olympiad}
        and r.first_day = ${olympiadGameDays(olympiad, DAYS).first}
        and r.last_day = ${olympiadGameDays(olympiad, DAYS).last} and r.concluded_day = ${FIRST}
      order by r.event, r.rank`.execute(db)
  ).rows.map((row) => [row.event, row.rank, row.house_id, row.reward, row.title, row.paid]);
const balances = async (worldId: string) =>
  (
    await sql<{
      holder: string;
      balance: string;
    }>`select coalesce(house_id::text, system_key) as holder,
        balance::text from game.accounts
      where world_id = ${worldId} and (kind = 'house' or system_key = 'faucet_games_rewards')`.execute(
      db,
    )
  ).rows.reduce<Record<string, number>>(
    (all, row) => ({ ...all, [row.holder]: Number(row.balance) }),
    {},
  );
const eventsOf = async (worldId: string) =>
  (
    await sql<{
      payload: { olympiad: number; results: unknown[] };
    }>`select payload from game.domain_events
      where type = 'GamesConcluded' and payload->>'worldId' = ${worldId} order by seq`.execute(db)
  ).rows.map((row) => row.payload);

describe('Jeux de l’Olympiade (#748)', () => {
  it('la configuration, le contrat et la base ont les mêmes épreuves', () => {
    expect([...CONFIG_EVENTS]).toEqual([...GAMES_EVENTS]);
  });

  it('la première clôture de l’Olympiade la conclut une fois, même rejouée : palmarès, titres, récompenses', async () => {
    // a et b à égalité (200), a plus ancienne ; c troisième, hors des deux rangs ; une maison PNJ et une maison exclue
    // devant elles ; d ne vend qu'après la fin de l'Olympiade ; c a seule des heures de mer.
    const { worldId, ids } = await newWorld([
      { age: 9, sales: 200 },
      { age: 5, sales: 200 },
      { age: 9, sales: 50, seaHours: 7 },
      { age: 9, sales: 900, npc: true },
      { age: 9, sales: 800, banned: true },
      { age: 9, sales: 0, late: 5_000 },
    ]);
    const [a, b, c] = ids;
    const twice = [olympicGames, { ...olympicGames, name: 'olympicGamesAgain' }];
    const first = await close(worldId, FIRST, RULES, twice);
    expect(first).toMatchObject({
      status: 'done',
      summary: {
        olympicGames: { olympiads: [{ olympiad: OLYMPIAD, ranks: 3, oboles: 700 }] },
        olympicGamesAgain: { olympiads: [] },
      },
    });
    expect(await resultsOf(worldId)).toEqual([
      ['operating_result', 1, a, '500', 'victor', '-500 500'],
      ['operating_result', 2, b, '200', null, '-200 200'],
      ['sea_hours', 1, c, '0', 'victor', ''],
    ]);
    const balance = await balances(worldId);
    expect([balance[a ?? ''], balance[b ?? ''], balance['faucet_games_rewards']]).toEqual([
      700, 400, -700,
    ]);
    const events = await eventsOf(worldId);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      olympiad: OLYMPIAD,
      firstDay: PAST.first,
      lastDay: PAST.last,
    });
    expect(events[0]?.results).toHaveLength(3);

    // La même clôture rejouée, puis les clôtures suivantes de l'Olympiade, n'y reviennent pas.
    expect((await close(worldId, FIRST)).status).toBe('skipped');
    expect(await close(worldId, FIRST + 1)).toMatchObject({
      summary: { olympicGames: { olympiads: [] } },
    });
    expect(await resultsOf(worldId)).toHaveLength(3);
    expect(await eventsOf(worldId)).toHaveLength(1);
  });

  it('deux moteurs concurrents : une seule conclusion', async () => {
    const { worldId } = await newWorld([{ age: 1, sales: 10 }]);
    const outcomes = await Promise.all([close(worldId, FIRST), close(worldId, FIRST)]);
    expect(outcomes.map((outcome) => outcome.status).sort()).toEqual(['done', 'skipped']);
    expect(await resultsOf(worldId)).toHaveLength(1);
    expect(await eventsOf(worldId)).toHaveLength(1);
  });

  it('récompenses nulles (épreuves et titres de la configuration initiale) : palmarès et titres, sans monnaie ; un seul événement, même rejouée', async () => {
    const { worldId, ids } = await newWorld([{ age: 1, sales: 10 }]);
    // La configuration initiale règle des récompenses depuis #765 : ses épreuves et ses titres, sans récompense.
    const games = initial.games
      ? {
          ...initial.games,
          events: initial.games.events.map((event) => ({
            ...event,
            ranks: event.ranks.map((rank) => ({ ...rank, rewardOboles: 0 })),
          })),
        }
      : null;
    expect(games?.events.flatMap((event) => event.ranks.map((rank) => rank.rewardOboles))).toEqual(
      Array(12).fill(0),
    );
    // Jouée deux fois dans la même clôture : les épreuves sans concurrent (fêtes, liturgies, heures de mer) ne font pas
    // conclure l'Olympiade une seconde fois.
    await close(worldId, FIRST, games, [
      olympicGames,
      { ...olympicGames, name: 'olympicGamesAgain' },
    ]);
    expect(await resultsOf(worldId)).toEqual([['operating_result', 1, ids[0], '0', 'victor', '']]);
    expect((await balances(worldId))['faucet_games_rewards']).toBe(0);
    expect(await eventsOf(worldId)).toHaveLength(1);
  });

  it('après une longue interruption, chaque Olympiade finie depuis la dernière clôture, une fois, dans l’ordre', async () => {
    const { worldId, ids } = await newWorld(
      [
        { age: 9, sales: 0, older: 30 },
        { age: 5, sales: 40 },
      ],
      OLDER.first + 20,
    );
    expect(await close(worldId, FIRST)).toMatchObject({
      summary: {
        olympicGames: {
          olympiads: [
            { olympiad: OLYMPIAD - 1, ranks: 1, oboles: 500 },
            { olympiad: OLYMPIAD, ranks: 1, oboles: 500 },
          ],
        },
      },
    });
    expect(await resultsOf(worldId, OLYMPIAD - 1)).toEqual([
      ['operating_result', 1, ids[0], '500', 'victor', '-500 500'],
    ]);
    expect(await resultsOf(worldId)).toEqual([
      ['operating_result', 1, ids[1], '500', 'victor', '-500 500'],
    ]);
    expect((await eventsOf(worldId)).map((event) => event.olympiad)).toEqual([
      OLYMPIAD - 1,
      OLYMPIAD,
    ]);
  });

  it('chaque clôture écrit le classement provisoire de l’Olympiade en cours, sans score (#1270)', async () => {
    // Ventes du jour FIRST, premier de l'Olympiade suivante : a devant b ; la maison PNJ et l'exclue ne sont pas classées.
    const { worldId, ids } = await newWorld([
      { age: 9, sales: 0, late: 300 },
      { age: 5, sales: 0, late: 500 },
      { age: 9, sales: 0, late: 900, npc: true },
      { age: 9, sales: 0, late: 800, banned: true },
    ]);
    const [a, b] = ids;
    const standingOf = async () =>
      (
        await sql<{
          day: number;
          olympiad: number;
          first_day: number;
          last_day: number;
          event: string;
          house_id: string;
          rank: number;
          competitors: number;
        }>`select day, olympiad, first_day, last_day, event, house_id, rank, competitors from game.games_standings
          where world_id = ${worldId} order by event, rank`.execute(db)
      ).rows.map((row) => Object.values(row));
    const next = olympiadGameDays(OLYMPIAD + 1, DAYS);
    // Dans l'ordre de la clôture : le classement provisoire bien avant la conclusion des Jeux.
    const steps = [gamesStanding, olympicGames];
    // Le premier jour de l'Olympiade, aucun jour n'est écoulé : rien n'est classé.
    expect(await close(worldId, FIRST, RULES, steps)).toMatchObject({
      summary: { gamesStanding: { standing: 0 } },
    });
    expect(await standingOf()).toEqual([]);
    // Le lendemain, le jour FIRST compte ; le classement de la veille est remplacé, celui de la conclusion n'y est pas.
    expect(await close(worldId, FIRST + 1, RULES, steps)).toMatchObject({
      summary: { gamesStanding: { standing: 2 }, olympicGames: { olympiads: [] } },
    });
    expect(await standingOf()).toEqual([
      [FIRST + 1, OLYMPIAD + 1, next.first, next.last, 'operating_result', b, 1, 2],
      [FIRST + 1, OLYMPIAD + 1, next.first, next.last, 'operating_result', a, 2, 2],
    ]);
    // Rejouée, la clôture ne réécrit rien.
    expect((await close(worldId, FIRST + 1, RULES, steps)).status).toBe('skipped');
    expect(await standingOf()).toHaveLength(2);
    // Sans section des Jeux, la clôture n'écrit pas de classement.
    const other = await newWorld([{ age: 1, sales: 0, late: 10 }], FIRST);
    expect(await close(other.worldId, FIRST + 1, null, steps)).toMatchObject({
      summary: { gamesStanding: { standing: null } },
    });
    expect(
      (
        await sql<{
          n: string;
        }>`select count(*)::text as n from game.games_standings where world_id = ${other.worldId}`.execute(
          db,
        )
      ).rows[0]?.n,
    ).toBe('0');
  });

  it('sans section, sans épreuve ouverte ou sans Olympiade finie, rien', async () => {
    const { worldId } = await newWorld([{ age: 1, sales: 10 }]);
    expect(await close(worldId, FIRST, null)).toMatchObject({
      summary: { olympicGames: { olympiads: [] } },
    });
    const other = await newWorld([{ age: 1, sales: 10 }]);
    await close(other.worldId, FIRST, { olympiadDays: DAYS, events: [] });
    // Un monde neuf, dont c'est la première clôture, n'a pas d'Olympiade à conclure.
    const fresh = await newWorld([{ age: 1, sales: 10 }], null);
    await close(fresh.worldId, FIRST);
    for (const id of [worldId, other.worldId, fresh.worldId]) {
      expect(await resultsOf(id)).toEqual([]);
      expect(await eventsOf(id)).toEqual([]);
    }
  });
});
