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
