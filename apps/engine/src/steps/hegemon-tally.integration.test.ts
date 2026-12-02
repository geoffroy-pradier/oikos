import { sql } from 'kysely';
import { afterAll, describe, expect, it } from 'vitest';
import { at, close, db, elections, newLeague, owner, TODAY } from './hegemon.integration-fixtures';
import { hegemonTally } from './hegemon-tally';
import { leagueDecrees } from './league-decrees';

// Dépouillement de l'élection de l'hégémon à la clôture (6.5, #739), après les décrets de ligue du jour.
afterAll(() => Promise.all([db.destroy(), owner.destroy()]));
const tally = (worldId: string) => close(worldId, [leagueDecrees, hegemonTally]);

describe('dépouillement de l’élection de l’hégémon', () => {
  it('la cité seule en tête devient hégémon, avec son événement', async () => {
    const league = await newLeague(3, [
      [0, 1],
      [1, 1],
      [2, 0],
    ]);
    expect(await tally(league.worldId)).toEqual([TODAY]);
    expect(await league.read()).toEqual({
      elections: ['elected:3:c1:-3:0:28'],
      hegemon: 'c1',
      events: ['elected:c1:c0:2:3'],
    });
  });

  it('une égalité garde l’hégémon sortant, même s’il n’est pas en tête ; sans bulletin aussi', async () => {
    const tie = await newLeague(3, [
      [0, 1],
      [1, 2],
    ]);
    await tally(tie.worldId);
    expect(await tie.read()).toEqual({
      elections: ['tie:2:c0:-3:0:28'],
      hegemon: 'c0',
      events: ['tie:c0:c0:0:2'],
    });
    const none = await newLeague(2);
    await tally(none.worldId);
    expect(await none.read()).toMatchObject({ hegemon: 'c0', events: ['tie:c0:c0:0:0'] });
  });

  it('une cité sans archonte ne vote pas : seuls les bulletins déposés comptent', async () => {
    // c2 n'a pas voté (aucun archonte en charge pour elle) : 1 contre 1, l'hégémon reste.
    const league = await newLeague(3, [
      [0, 0],
      [1, 1],
    ]);
    await tally(league.worldId);
    expect(await league.read()).toMatchObject({ hegemon: 'c0', events: ['tie:c0:c0:1:2'] });
  });

  it('une cité qui quitte la ligue pendant le vote ne compte plus, ni comme votante ni comme choisie', async () => {
    // Sans le départ de c2, réglé par la même clôture avant le dépouillement, c2 l'emporterait par deux voix contre une.
    const league = await newLeague(4, [
      [0, 2],
      [2, 2],
      [1, 1],
    ]);
    await league.leave(2);
    await tally(league.worldId);
    expect(await league.read()).toEqual({
      elections: ['elected:1:c1:-3:0:28'],
      hegemon: 'c1',
      events: ['elected:c1:c0:1:1'],
    });
  });

  it('une cité qui quitte la ligue puis y revient avant le dépouillement y vote, et son ancien bulletin compte', async () => {
    // Seule compte l'appartenance au dépouillement : c2, sortie il y a une heure et revenue il y a une demi-heure, l'emporte.
    const league = await newLeague(4, [
      [0, 2],
      [2, 2],
      [1, 1],
    ]);
    const c2 = league.cities[2] ?? '';
    await owner.transaction().execute(async (trx) => {
      await sql`alter table game.decrees disable trigger decrees_guard`.execute(trx);
      await sql`alter table game.league_members disable trigger league_members_guard,
        disable trigger league_members_hegemon_member`.execute(trx);
      await sql`update game.league_members set left_at = now() - interval '1 hour', exit_reason = 'dissolved'
        where city_id = ${c2}`.execute(trx);
      await sql`with d as (insert into game.decrees (world_id, city_id, model, params, office_id, proposed_by, proposed_at,
          voting_closes_at, quorum_bps, status, tallied_at, electorate, votes_for, votes_against, applied_at)
        select world_id, ${c2}, 'league_found', '{"name": "Ligue"}', id, house_id, now() - interval '3 days',
          now() - interval '2 days', 0, 'applied', now(), 0, 0, 0, now() from game.offices where id = ${league.officeId}
        returning id, world_id)
      insert into game.league_members (league_id, world_id, city_id, entry_decree_id, joined_at)
      select ${league.leagueId}, world_id, ${c2}, id, now() - interval '30 minutes' from d`.execute(
        trx,
      );
      await sql`alter table game.decrees enable trigger decrees_guard`.execute(trx);
      await sql`alter table game.league_members enable trigger league_members_guard,
        enable trigger league_members_hegemon_member`.execute(trx);
    });
    await tally(league.worldId);
    expect(await league.read()).toMatchObject({ hegemon: 'c2', events: ['elected:c2:c0:2:3'] });
  });

  it('l’hégémon qui part pendant le vote laisse l’hégémonie au plus ancien ; l’égalité la lui garde', async () => {
    const league = await newLeague(3, [
      [1, 2],
      [2, 1],
      [0, 0],
    ]);
    await league.leave(0);
    await tally(league.worldId);
    expect(await league.read()).toMatchObject({ hegemon: 'c1', events: ['tie:c1:c1:1:2'] });
  });

  it('une ligue dissoute avant le dépouillement n’élit personne', async () => {
    const league = await newLeague(2, [[0, 1]], { dissolved: true });
    await tally(league.worldId);
    expect(await league.read()).toEqual({
      elections: ['dissolved:0:-:-3:0:28'],
      hegemon: 'c0',
      events: [],
    });
  });

  it('dépouillé une seule fois, même rejoué', async () => {
    const league = await newLeague(2, [
      [0, 1],
      [1, 1],
    ]);
    const step = () =>
      db.transaction().execute((trx) =>
        hegemonTally.run({
          trx,
          worldId: league.worldId,
          gameDay: TODAY,
          closeAt: at(TODAY),
          config: elections,
        }),
      );
    expect(await step()).toEqual({ tallied: 1, elected: 1, tied: 0, dissolved: 0 });
    expect(await step()).toEqual({ tallied: 0, elected: 0, tied: 0, dissolved: 0 });
    expect(await league.read()).toEqual({
      elections: ['elected:2:c1:-3:0:28'],
      hegemon: 'c1',
      events: ['elected:c1:c0:2:2'],
    });
  });
});

describe('dépouillement et bulletins concurrents', () => {
  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  /** Une ligue de deux cités dont le vote finit dans une seconde et demie ; la charge de c0 vote pour c1. */
  async function closingSoon() {
    const league = await newLeague(2, [], { vote: false });
    const [electionId] = (
      await sql<{
        id: string;
      }>`insert into game.hegemon_elections (world_id, league_id, voting_opens_at, voting_closes_at, term_ends_at)
        values (${league.worldId}, ${league.leagueId}, now() - interval '1 hour', now() + interval '1.5 seconds',
          now() + interval '28 days') returning id`.execute(owner)
    ).rows.map((row) => row.id);
    const vote = (trx: typeof db) =>
      sql`insert into game.hegemon_ballots (election_id, world_id, city_id, office_id, candidate_city_id)
        values (${electionId}, ${league.worldId}, ${league.cities[0]}, ${league.officeId}, ${league.cities[1]})`.execute(
        trx,
      );
    const run = (trx: typeof db) =>
      hegemonTally.run({
        trx,
        worldId: league.worldId,
        gameDay: TODAY,
        closeAt: new Date(),
        config: elections,
      });
    return { ...league, vote, run };
  }
  const pending = <T>(promise: Promise<T>) => {
    const state = { settled: false };
    void promise.then(
      () => (state.settled = true),
      () => (state.settled = true),
    );
    return state;
  };

  it('un bulletin déposé avant la fin du vote et validé pendant le dépouillement est attendu et compté', async () => {
    const league = await closingSoon();
    const ballot = await db.startTransaction().execute();
    await league.vote(ballot);
    await sleep(1_600);
    const tallied = db.transaction().execute((trx) => league.run(trx));
    const state = pending(tallied);
    await sleep(300);
    expect(state.settled).toBe(false);
    await ballot.commit().execute();
    expect(await tallied).toEqual({ tallied: 1, elected: 1, tied: 0, dissolved: 0 });
    expect(await league.read()).toMatchObject({ hegemon: 'c1', events: ['elected:c1:c0:1:1'] });
  });

  it('un bulletin commencé avant la fin du vote mais qui attend le dépouillement est refusé', async () => {
    const league = await closingSoon();
    const ballot = await db.startTransaction().execute();
    await sql`select now()`.execute(ballot);
    await sleep(1_600);
    const tallying = await db.startTransaction().execute();
    expect(await league.run(tallying)).toEqual({ tallied: 1, elected: 0, tied: 1, dissolved: 0 });
    const late = league.vote(ballot);
    const state = pending(late);
    await sleep(300);
    expect(state.settled).toBe(false);
    await tallying.commit().execute();
    await expect(late).rejects.toMatchObject({ constraint: 'hegemon_ballots_voting_period' });
    await ballot.rollback().execute();
    expect(await league.read()).toMatchObject({ hegemon: 'c0', events: ['tie:c0:c0:0:0'] });
  });
});
