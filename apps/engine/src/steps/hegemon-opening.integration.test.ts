import { sql } from 'kysely';
import { afterAll, describe, expect, it } from 'vitest';
import { at, close, db, elections, newLeague, owner, TODAY } from './hegemon.integration-fixtures';
import { hegemonOpening } from './hegemon-opening';
import { hegemonTally } from './hegemon-tally';
import { leagueDecrees } from './league-decrees';

// Ouverture de l'élection de l'hégémon à la clôture (6.5, #739), après le dépouillement du jour.
afterAll(() => Promise.all([db.destroy(), owner.destroy()]));
const STEPS = [leagueDecrees, hegemonTally, hegemonOpening];

describe('ouverture de l’élection de l’hégémon', () => {
  it('le mandat suivant s’ouvre à la clôture qui dépouille, à la fin du mandat qui commence', async () => {
    const league = await newLeague(3, [
      [0, 1],
      [1, 1],
    ]);
    await close(league.worldId, STEPS);
    expect((await league.read()).elections).toEqual(['elected:2:c1:-3:0:28', 'open:-:-:25:28:56']);
  });

  it('le premier mandat un mandat après la clôture ; rien sans la configuration de l’hégémon', async () => {
    const off = await newLeague(2, [], { vote: false });
    await close(off.worldId, STEPS, { ...elections, leagues: { portDuesDiscountBps: 0 } });
    expect((await off.read()).elections).toEqual([]);
    const first = await newLeague(2, [], { vote: false });
    await close(first.worldId, STEPS);
    expect((await first.read()).elections).toEqual(['open:-:-:25:28:56']);
  });

  it('une seule élection ouverte, même rejouée ; aucune pour une ligue dissoute', async () => {
    const league = await newLeague(2, [], { vote: false });
    const step = () =>
      db.transaction().execute((trx) =>
        hegemonOpening.run({
          trx,
          worldId: league.worldId,
          gameDay: TODAY,
          closeAt: at(TODAY),
          config: elections,
        }),
      );
    expect(await step()).toEqual({ opened: 1 });
    expect(await step()).toEqual({ opened: 0 });
    const dissolved = await newLeague(2, [[0, 1]], { dissolved: true });
    await close(dissolved.worldId, STEPS);
    expect((await dissolved.read()).elections).toEqual(['dissolved:0:-:-3:0:28']);
  });

  /** Élections passées de la ligue, dépouillées à égalité, aux jours [vote ouvert, vote clos, fin du mandat]. */
  const past = (leagueId: string, terms: [number, number, number][]) =>
    owner.transaction().execute(async (trx) => {
      await sql`alter table game.hegemon_elections disable trigger hegemon_elections_guard`.execute(
        trx,
      );
      for (const [opens, closes, ends] of terms)
        await sql`insert into game.hegemon_elections (world_id, league_id, voting_opens_at, voting_closes_at, term_ends_at,
            tallied_at, ballots, outcome, hegemon_city_id)
          select world_id, id, ${at(TODAY + opens)}, ${at(TODAY + closes)}, ${at(TODAY + ends)}, ${at(TODAY + closes)}, 0,
            'tie', hegemon_city_id
          from game.leagues where id = ${leagueId}`.execute(trx);
      await sql`alter table game.hegemon_elections enable trigger hegemon_elections_guard`.execute(
        trx,
      );
    });

  it('après deux mandats, le suivant commence à la fin du dernier', async () => {
    const league = await newLeague(2, [], { vote: false });
    await past(league.leagueId, [
      [-54, -51, -23],
      [-26, -23, 5],
    ]);
    await close(league.worldId, STEPS);
    expect((await league.read()).elections).toEqual([
      'tie:0:c0:-54:-51:-23',
      'tie:0:c0:-26:-23:5',
      'open:-:-:2:5:33',
    ]);
  });

  it('un vote manqué (moteur arrêté) se rouvre entier, et l’hégémon reste d’ici là', async () => {
    const league = await newLeague(2, [], { vote: false });
    // Mandat précédent fini hier : le vote du suivant aurait dû s'ouvrir il y a quatre jours.
    await past(league.leagueId, [[-32, -29, -1]]);
    await close(league.worldId, STEPS);
    expect(await league.read()).toMatchObject({
      elections: ['tie:0:c0:-32:-29:-1', 'open:-:-:0:3:31'],
      hegemon: 'c0',
    });
  });
});
