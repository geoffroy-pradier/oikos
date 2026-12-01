import { randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import { afterAll, describe, expect, it } from 'vitest';
import { code, rows } from './city-decree.integration-fixtures';
import { app, open, scene as conflictScene, WHEAT } from './conflict.integration-fixtures';
import { appWithConfig, db, owner, send } from './voyage.integration-fixtures';

// Contributions aux conflits (6.5, 5.5, #742), contre Supabase local, dans les scènes de `conflict.integration-fixtures`.
afterAll(() => Promise.all([db.destroy(), owner.destroy()]));

const closed = appWithConfig((config) => ({ ...open(config), conflicts: undefined }));
async function scene() {
  const found = await conflictScene();
  const contribute = (input: object, user: string = found.alice.user, key?: string, via = app) =>
    send(
      user,
      'conflict.contribute',
      { conflictId: found.conflictId, oboles: 0, supplies: [], galleyShipIds: [], ...input },
      key,
      via,
    );
  return { ...found, contribute };
}

describe('conflict.contribute (6.5, 5.5 ; #742)', () => {
  it('oboles, vivres et galère, à la valeur vue ; rejouée, la commande ne verse rien de plus', async () => {
    const { contribute, state, galley, conflictId, alice } = await scene();
    const before = await state();
    const value = 50 + 10 * WHEAT + 100;
    const input = {
      oboles: 50,
      supplies: [{ goodId: 'wheat', quantity: 10 }],
      galleyShipIds: [galley.toUpperCase()],
      expectedValueOboles: value,
    };
    const key = randomUUID();
    const first = await contribute(input, alice.user, key);
    expect(first.body).toMatchObject({
      ok: true,
      data: {
        conflictId,
        side: 'declarer',
        oboles: 50,
        galleyShipIds: [galley],
        valueOboles: value,
      },
    });
    expect(await state()).toEqual({
      balance: before.balance - 50,
      wheat: 30,
      sink: before.sink + 50,
      contributions: 1,
      galleys: 1,
    });
    const replay = await contribute(input, alice.user, key);
    expect(replay.body).toEqual(first.body);
    expect((await state()).balance).toBe(before.balance - 50);
    const events = await rows(sql<{
      payload: Record<string, unknown>;
    }>`select payload from game.domain_events
      where type = 'ConflictContributed' and payload ->> 'conflictId' = ${conflictId}`);
    expect(events.map((event) => event.payload)).toEqual([
      expect.objectContaining({
        houseId: alice.houseId,
        valueOboles: value,
        supplies: input.supplies,
      }),
    ]);
  });

  it('refuse ce que les règles et les camps ne permettent pas, sans rien verser', async () => {
    const { world, contribute, state, galley, buy, end, alice } = await scene();
    const metic = await world.player(world.kalliste, false);
    const halos = randomUUID();
    await sql`insert into game.cities (id, world_id, slug, name) values (${halos}, ${world.worldId}, 'halos', 'H')`.execute(
      owner,
    );
    const outsider = await world.player(halos);
    const coaster = await buy(alice.user, 'coaster');
    const other = await buy(metic.user);
    const before = await state();
    const cases: [object, string, string?][] = [
      [{ oboles: 10, expectedValueOboles: 10 }, 'NOT_CITIZEN', metic.user],
      [{ oboles: 10, expectedValueOboles: 10 }, 'NOT_IN_CONFLICT', outsider.user],
      [{ oboles: 10, expectedValueOboles: 11 }, 'VALUE_CHANGED'],
      [{ oboles: 10 ** 9, expectedValueOboles: 10 ** 9 }, 'INSUFFICIENT_FUNDS'],
      [
        { supplies: [{ goodId: 'olive_oil', quantity: 1 }], expectedValueOboles: 1 },
        'GOOD_NOT_SUPPLY',
      ],
      [
        { supplies: [{ goodId: 'wheat', quantity: 41 }], expectedValueOboles: 41 * WHEAT },
        'INSUFFICIENT_STOCK',
      ],
      [{ galleyShipIds: [other], expectedValueOboles: 100 }, 'SHIP_NOT_FOUND'],
      [{ galleyShipIds: [coaster], expectedValueOboles: 100 }, 'SHIP_NOT_GALLEY'],
      [{ conflictId: randomUUID(), oboles: 10, expectedValueOboles: 10 }, 'CONFLICT_NOT_FOUND'],
    ];
    for (const [input, expected, user] of cases)
      expect([expected, code(await contribute(input, user))]).toEqual([expected, expected]);
    expect(
      code(await contribute({ oboles: 1, expectedValueOboles: 1 }, alice.user, undefined, closed)),
    ).toBe('CONTRIBUTIONS_CLOSED');
    await sql`update game.ships set laid_up_at = now() where id = ${galley}`.execute(owner);
    expect(code(await contribute({ galleyShipIds: [galley], expectedValueOboles: 100 }))).toBe(
      'SHIP_NOT_READY',
    );
    await end();
    expect(code(await contribute({ oboles: 10, expectedValueOboles: 10 }))).toBe(
      'CONFLICT_NOT_FOUND',
    );
    expect(await state()).toEqual(before);
  });

  it('valeur ou score d’un camp hors des entiers sûrs : CONTRIBUTION_TOO_LARGE, rien de versé', async () => {
    const { contribute, galley, state } = await scene();
    const max = Number.MAX_SAFE_INTEGER;
    const huge = appWithConfig((config) => {
      const opened = open(config);
      const classes = opened.ships.classes.map((row) =>
        row.id === 'galley' ? { ...row, purchaseCostOboles: max } : row,
      );
      return { ...opened, ships: { ...opened.ships, classes } };
    });
    const big = (oboles: number) => ({ oboles, galleyShipIds: [galley], expectedValueOboles: max });
    const via = async (input: object) => code(await contribute(input, undefined, undefined, huge));
    // Une obole et la galère : une valeur au-delà des entiers sûrs ; la galère seule après une obole : le score du camp.
    expect(await via(big(1))).toBe('CONTRIBUTION_TOO_LARGE');
    expect(code(await contribute({ oboles: 1, expectedValueOboles: 1 }))).toBe('ok');
    const before = await state();
    expect(await via(big(0))).toBe('CONTRIBUTION_TOO_LARGE');
    expect(await state()).toEqual(before);
  });

  it('sous concurrence, une galère s’engage une fois, ou part', async () => {
    const { contribute, galley, buy, alice, sail, state } = await scene();
    const both = await Promise.all([
      contribute({ oboles: 5, galleyShipIds: [galley], expectedValueOboles: 105 }),
      contribute({ oboles: 5, galleyShipIds: [galley], expectedValueOboles: 105 }),
    ]);
    expect(both.map(code).sort()).toEqual(['SHIP_ENGAGED', 'ok']);
    expect(await state()).toMatchObject({ contributions: 1, galleys: 1 });
    const second = await buy(alice.user);
    const race = await Promise.all([
      contribute({ galleyShipIds: [second], expectedValueOboles: 100 }),
      sail(second),
    ]);
    const [engaged, sailed] = race.map(code);
    expect([engaged, sailed]).toContainEqual('ok');
    // L'une ou l'autre : engagée, elle reste à quai ; partie, elle n'est pas engagée.
    expect(engaged === 'ok').toBe(sailed === 'SHIP_ENGAGED');
    expect(sailed === 'ok').toBe(engaged === 'SHIP_NOT_READY');
  });
});
