import { randomUUID } from 'node:crypto';
import {
  createConfigLoader,
  ensureInitialConfig,
  INITIAL_CONFIG,
  type GameConfig,
} from '@oikos/config';
import { createDb, serviceRoleUrl } from '@oikos/db';
import { dailyCloseAt, gameDayAt } from '@oikos/sim';
import { sql } from 'kysely';
import type { CloseStep } from '../close';
import { closeWorld } from '../scheduler';

/**
 * Jeux d'essai de l'élection de l'hégémon à la clôture (6.5, #739), contre Supabase local : chaque test a son monde, une
 * ligue de ses cités `c0` (hégémon) à `cN`, posée garde levée, et une élection close à la clôture du jour.
 */
const DATABASE_URL =
  process.env['DATABASE_URL'] ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
export const db = createDb(serviceRoleUrl(DATABASE_URL));
export const owner = createDb(DATABASE_URL);
const initial = INITIAL_CONFIG as GameConfig;
export const clock = {
  tickMinutes: 10,
  dailyCloseHour: 4,
  timezone: 'Europe/Paris',
  seasonDays: 7,
};
const decrees = initial.decrees ?? {
  votingDays: 2,
  quorumBps: 0,
  maxOpenPerCity: 3,
  spendingCapShareBps: 0,
  models: {},
};
/** Mandat de 28 jours, vote de 3 ; le départ d'une ligue est ouvert. */
export const elections: GameConfig = {
  ...initial,
  clock,
  leagues: { portDuesDiscountBps: 0, hegemonTermDays: 28, hegemonVotingDays: 3 },
  decrees: { ...decrees, models: { ...decrees.models, league_leave: {} } },
};
/** Jour de jeu en cours : sa clôture est passée. */
export const TODAY = gameDayAt(new Date(), clock);
export const at = (day: number) => dailyCloseAt(day, clock);
const loaded = ensureInitialConfig(db, INITIAL_CONFIG).then(() =>
  createConfigLoader(db).at(new Date()),
);
/** La clôture du jour du monde, avec ces étapes et cette configuration. */
export const close = async (worldId: string, steps: CloseStep[], config = elections) => {
  const base = await loaded;
  return closeWorld(db, {
    worldId,
    now: at(TODAY),
    config: { at: async () => ({ ...base, config }) },
    steps,
  });
};

const GUARDED = ['decrees', 'leagues', 'league_members', 'hegemon_elections', 'hegemon_ballots'];
/**
 * Un monde de `size` cités en ligue (`c0` hégémon), une charge d'archonte (qui porte les bulletins posés), et, sauf
 * `vote: null`, une élection dont le vote s'est clos à la clôture du jour, avec ses bulletins `[votante, choisie]`.
 */
export async function newLeague(
  size: number,
  ballots: [number, number][] = [],
  { vote = true, dissolved = false } = {},
) {
  const [worldId, leagueId, houseId, officeId, electionId] = [
    randomUUID(),
    randomUUID(),
    randomUUID(),
    randomUUID(),
    randomUUID(),
  ];
  const cities: string[] = Array.from({ length: size }, () => randomUUID()).sort();
  await owner.transaction().execute(async (trx) => {
    for (const table of ['elections', 'offices', ...GUARDED])
      await sql`alter table ${sql.table(`game.${table}`)} disable trigger ${sql.ref(`${table}_guard`)}`.execute(
        trx,
      );
    await sql`insert into game.worlds (id, slug, name) values (${worldId}, ${`h-${worldId.slice(0, 12)}`}, 'Test')`.execute(
      trx,
    );
    for (const [index, cityId] of cities.entries())
      await sql`insert into game.cities (id, world_id, slug, name) values (${cityId}, ${worldId}, ${`c${index}`}, 'C')`.execute(
        trx,
      );
    const userId = randomUUID();
    await sql`with player as (insert into auth.users (id, email) values (${userId}, ${`${userId}@example.test`}))
      insert into game.houses (id, world_id, user_id, name, blazon) values (${houseId}, ${worldId}, ${userId}, 'Maison Test', '{}')`.execute(
      trx,
    );
    await sql`with e as (insert into game.elections (world_id, city_id, office, candidacy_opens_at, voting_opens_at, voting_closes_at, term_ends_at, tallied_at)
        values (${worldId}, ${cities[0]}, 'archon', now() - interval '9 days', now() - interval '8 days', now() - interval '7 days', now() + interval '20 days', now())
        returning *)
      insert into game.offices (id, world_id, city_id, office, house_id, election_id, starts_at, ends_at)
      select ${officeId}, world_id, city_id, office, ${houseId}, id, voting_closes_at, term_ends_at from e`.execute(
      trx,
    );
    // Décret d'entrée de chaque cité, la fondation pour `c0`, puis la ligue et ses membres, entrés dans l'ordre.
    for (const [index, cityId] of cities.entries()) {
      await sql`insert into game.decrees (id, world_id, city_id, model, params, office_id, proposed_by, proposed_at,
          voting_closes_at, quorum_bps, status, tallied_at, electorate, votes_for, votes_against, applied_at)
        values (${index === 0 ? leagueId : randomUUID()}, ${worldId}, ${cityId}, 'league_found', '{"name": "Ligue"}', ${officeId},
          ${houseId}, now() - interval '9 days', now() - interval '8 days', 0, 'applied', now(), 0, 0, 0, now())`.execute(
        trx,
      );
      if (index === 0)
        await sql`insert into game.leagues (id, world_id, name, hegemon_city_id, founding_decree_id, dissolved_at)
          values (${leagueId}, ${worldId}, 'Ligue de Délos', ${cityId}, ${leagueId}, ${dissolved ? sql`now()` : null})`.execute(
          trx,
        );
      await sql`insert into game.league_members (league_id, world_id, city_id, entry_decree_id, joined_at, left_at, exit_reason)
        select ${leagueId}, ${worldId}, ${cityId}, id, now() - interval '8 days' + ${index} * interval '1 second',
          ${dissolved ? sql`now()` : null}, ${dissolved ? 'dissolved' : null}
        from game.decrees where city_id = ${cityId} and model = 'league_found'`.execute(trx);
    }
    if (vote)
      await sql`insert into game.hegemon_elections (id, world_id, league_id, voting_opens_at, voting_closes_at, term_ends_at)
        values (${electionId}, ${worldId}, ${leagueId}, ${at(TODAY - 3)}, ${at(TODAY)}, ${at(TODAY + 28)})`.execute(
        trx,
      );
    for (const [voter, candidate] of ballots)
      await sql`insert into game.hegemon_ballots (election_id, world_id, city_id, office_id, candidate_city_id, cast_at)
        values (${electionId}, ${worldId}, ${cities[voter]}, ${officeId}, ${cities[candidate]}, ${at(TODAY - 1)})`.execute(
        trx,
      );
    // Jeu d'essai, pas code du jeu : l'hégémon membre de sa ligue est contrôlé aussitôt, avant de relever les gardes.
    // eslint-disable-next-line no-restricted-syntax
    await sql`set constraints game.leagues_hegemon_member, game.league_members_hegemon_member immediate`.execute(
      trx,
    );
    for (const table of ['elections', 'offices', ...GUARDED])
      await sql`alter table ${sql.table(`game.${table}`)} enable trigger ${sql.ref(`${table}_guard`)}`.execute(
        trx,
      );
  });
  /** Départ de la cité, par un décret adopté que la clôture règle avant le dépouillement. */
  const leave = (city: number) =>
    owner.transaction().execute(async (trx) => {
      await sql`alter table game.decrees disable trigger decrees_guard`.execute(trx);
      await sql`insert into game.decrees (world_id, city_id, model, params, office_id, proposed_by, proposed_at,
          voting_closes_at, quorum_bps, status, tallied_at, electorate, votes_for, votes_against)
        values (${worldId}, ${cities[city]}, 'league_leave', '{}', ${officeId}, ${houseId}, now() - interval '3 days',
          now() - interval '2 days', 0, 'adopted', now(), 0, 0, 0)`.execute(trx);
      await sql`alter table game.decrees enable trigger decrees_guard`.execute(trx);
    });
  const name = (id: string | null) => (id ? `c${cities.indexOf(id)}` : '-');
  /** Élections de la ligue (issue, bulletins, hégémon, jours du calendrier), hégémon et événements. */
  const read = async () => {
    const rows = await db
      .selectFrom('game.hegemon_elections')
      .selectAll()
      .where('league_id', '=', leagueId)
      .orderBy('voting_closes_at')
      .execute();
    const day = (instant: Date) => gameDayAt(instant, clock) - TODAY;
    const league = await db
      .selectFrom('game.leagues')
      .select('hegemon_city_id')
      .where('id', '=', leagueId)
      .executeTakeFirstOrThrow();
    const events = (
      await sql<{ payload: Record<string, string | number> }>`select payload from game.domain_events
        where type = 'HegemonElected' and payload ->> 'leagueId' = ${leagueId} order by seq`.execute(
        db,
      )
    ).rows.map(({ payload: p }) =>
      [
        p['outcome'],
        name(p['cityId'] as string),
        name(p['previousCityId'] as string),
        p['votes'],
        p['ballots'],
      ].join(':'),
    );
    return {
      elections: rows.map((row) =>
        [
          row.outcome ?? 'open',
          row.ballots ?? '-',
          name(row.hegemon_city_id),
          day(row.voting_opens_at),
          day(row.voting_closes_at),
          day(row.term_ends_at),
        ].join(':'),
      ),
      hegemon: name(league.hegemon_city_id),
      events,
    };
  };
  return { worldId, leagueId, electionId, officeId, cities, leave, read };
}
