import { randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import { afterAll, describe, expect, it } from 'vitest';
import { code, db, newWorld, owner, rows } from './city-decree.integration-fixtures';
import { send } from './voyage.integration-fixtures';

// Vote à l'élection de l'hégémon (6.5, #739), contre Supabase local. Chaque test a son monde : Kallistè, dont Alice est
// l'archonte en charge, Elaia, sans archonte, et Chios, posées en ligue garde levée avec Kallistè pour hégémon, plus Samos,
// hors de la ligue. L'élection est posée par le propriétaire sous les gardes de la base.
afterAll(() => Promise.all([db.destroy(), owner.destroy()]));
type World = Awaited<ReturnType<typeof newWorld>>;
const unguarded = (tables: string[], statement: ReturnType<typeof sql>) =>
  owner.transaction().execute(async (trx) => {
    for (const table of tables)
      await sql`alter table ${sql.table(`game.${table}`)} disable trigger ${sql.ref(`${table}_guard`)}`.execute(
        trx,
      );
    // Contrôle différé de l'hégémon (#1101), levé avec la garde des ligues ou des membres.
    for (const table of tables.filter((name) => name === 'leagues' || name === 'league_members'))
      await sql`alter table ${sql.table(`game.${table}`)} disable trigger ${sql.ref(`${table}_hegemon_member`)}`.execute(
        trx,
      );
    await statement.execute(trx);
    for (const table of tables)
      await sql`alter table ${sql.table(`game.${table}`)} enable trigger ${sql.ref(`${table}_guard`)}`.execute(
        trx,
      );
    for (const table of tables.filter((name) => name === 'leagues' || name === 'league_members'))
      await sql`alter table ${sql.table(`game.${table}`)} enable trigger ${sql.ref(`${table}_hegemon_member`)}`.execute(
        trx,
      );
  });

/** La ligue de Kallistè, Elaia et Chios, et une élection au vote ouvert (ou à ces dates) ; Samos reste dehors. */
async function league(
  world: World,
  opens = "now() - interval '1 hour'",
  closes = "now() + interval '2 days'",
) {
  const [leagueId, chios, samos] = [randomUUID(), randomUUID(), randomUUID()];
  await sql`insert into game.cities (id, world_id, slug, name) values (${chios}, ${world.worldId}, 'chios', 'C'),
    (${samos}, ${world.worldId}, 'samos', 'S')`.execute(owner);
  const members = [world.kalliste, world.elaia, chios];
  await unguarded(
    ['decrees', 'leagues', 'league_members'],
    sql`with d as (insert into game.decrees (world_id, city_id, model, params, office_id, proposed_by, proposed_at,
          voting_closes_at, quorum_bps, status, tallied_at, electorate, votes_for, votes_against, applied_at)
        select o.world_id, c.city, 'league_found', '{"name": "Ligue"}', o.id, o.house_id, now() - interval '9 days',
          now() - interval '8 days', 0, 'applied', now(), 0, 0, 0, now()
        from game.offices o, unnest(${members}::uuid[]) with ordinality as c (city, rank) where o.world_id = ${world.worldId}
        returning id, city_id),
      l as (insert into game.leagues (id, world_id, name, hegemon_city_id, founding_decree_id)
        select ${leagueId}, ${world.worldId}, 'Ligue de Délos', city_id, id from d where city_id = ${world.kalliste})
      insert into game.league_members (league_id, world_id, city_id, entry_decree_id)
      select ${leagueId}, ${world.worldId}, city_id, id from d`,
  );
  const [election] = await rows(sql<{
    id: string;
  }>`insert into game.hegemon_elections (world_id, league_id,
      voting_opens_at, voting_closes_at, term_ends_at)
    values (${world.worldId}, ${leagueId}, ${sql.raw(opens)}, ${sql.raw(closes)}, now() + interval '30 days') returning id`);
  return { leagueId, electionId: election?.id ?? '', chios, samos };
}
const vote = (user: string, electionId: string, cityId: string, key?: string) =>
  send(user, 'league.voteHegemon', { electionId, cityId }, key);
/** Sortie de la ligue, posée telle quelle à l'instant. */
const leave = (cityId: string) =>
  unguarded(
    ['league_members'],
    sql`update game.league_members set left_at = now(), exit_reason = 'dissolved' where city_id = ${cityId}`,
  );

describe('league.voteHegemon', () => {
  it('l’archonte en charge vote pour sa cité, une fois ; ni la réponse ni l’événement ne disent pour qui', async () => {
    const world = await newWorld();
    const { leagueId, electionId } = await league(world);
    const key = randomUUID();
    const first = await vote(world.alice.user, electionId, world.elaia.toUpperCase(), key);
    expect(first.status).toBe(200);
    expect(first.body.data).toEqual({
      electionId,
      cityId: world.kalliste,
      castAt: expect.any(String),
    });
    expect(await vote(world.alice.user, electionId, world.elaia.toUpperCase(), key)).toEqual(first);
    expect(code(await vote(world.alice.user, electionId, world.kalliste))).toBe('ALREADY_VOTED');
    const events = await rows(sql<{ payload: unknown }>`select payload from game.domain_events
      where type = 'HegemonBallotCast' and payload->>'electionId' = ${electionId}`);
    expect(events.map((event) => event.payload)).toEqual([
      { electionId, leagueId, cityId: world.kalliste, houseId: world.alice.houseId },
    ]);
    const ballots = await rows(sql<{
      city_id: string;
      candidate_city_id: string;
    }>`select city_id, candidate_city_id
      from game.hegemon_ballots where election_id = ${electionId}`);
    expect(ballots).toEqual([{ city_id: world.kalliste, candidate_city_id: world.elaia }]);
  });

  it('une cité sans archonte ne vote pas ; un citoyen qui n’est pas l’archonte non plus', async () => {
    const world = await newWorld();
    const { electionId } = await league(world);
    const [bob, elaian] = [await world.player(), await world.player(world.elaia)];
    expect(code(await vote(bob.user, electionId, world.kalliste))).toBe('NOT_ARCHON');
    expect(code(await vote(elaian.user, electionId, world.elaia))).toBe('NOT_ARCHON');
    expect(code(await vote(bob.user, randomUUID(), world.kalliste))).toBe(
      'HEGEMON_ELECTION_NOT_FOUND',
    );
    // Ostracisée, Alice a quitté sa charge : Kallistè n'a plus d'archonte.
    await unguarded(
      ['offices'],
      sql`update game.offices set vacated_at = now() where house_id = ${world.alice.houseId}`,
    );
    expect(code(await vote(world.alice.user, electionId, world.kalliste))).toBe('NOT_ARCHON');
  });

  it('une cité qui a quitté la ligue pendant le vote n’y vote plus et n’y est plus choisie', async () => {
    const world = await newWorld();
    const { electionId, chios, samos } = await league(world);
    expect(code(await vote(world.alice.user, electionId, samos))).toBe('CANDIDATE_NOT_IN_LEAGUE');
    await leave(chios);
    expect(code(await vote(world.alice.user, electionId, chios))).toBe('CANDIDATE_NOT_IN_LEAGUE');
    await leave(world.kalliste);
    expect(code(await vote(world.alice.user, electionId, world.elaia))).toBe('NOT_IN_LEAGUE');
  });

  it('hors du vote : pas encore ouvert, clos, ou d’un autre monde', async () => {
    const world = await newWorld();
    const early = await league(world, "now() + interval '1 hour'", "now() + interval '2 days'");
    expect(code(await vote(world.alice.user, early.electionId, world.elaia))).toBe('VOTING_CLOSED');
    const other = await newWorld();
    const elsewhere = await league(other);
    expect(code(await vote(world.alice.user, elsewhere.electionId, other.elaia))).toBe(
      'HEGEMON_ELECTION_NOT_FOUND',
    );
    await unguarded(
      ['hegemon_elections'],
      sql`update game.hegemon_elections set voting_opens_at = now() - interval '1 hour', voting_closes_at = now() - interval '1 minute'
        where id = ${early.electionId}`,
    );
    expect(code(await vote(world.alice.user, early.electionId, world.elaia))).toBe('VOTING_CLOSED');
  });

  it('votes concurrents : un seul bulletin par cité, sous une seule réponse favorable', async () => {
    const world = await newWorld();
    const { electionId, chios } = await league(world);
    const replies = await Promise.all(
      [world.kalliste, world.elaia, chios, world.kalliste].map((cityId) =>
        vote(world.alice.user, electionId, cityId),
      ),
    );
    expect(replies.map(code).sort()).toEqual([
      'ALREADY_VOTED',
      'ALREADY_VOTED',
      'ALREADY_VOTED',
      'ok',
    ]);
    const [count] = await rows(sql<{
      n: number;
    }>`select count(*)::int as n from game.hegemon_ballots
      where election_id = ${electionId}`);
    expect(count?.n).toBe(1);
  });
});
