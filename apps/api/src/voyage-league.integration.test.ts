import { randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import { afterAll, describe, expect, it } from 'vitest';
import { newWorld } from './city-decree.integration-fixtures';
import { TEST_CONFIG } from './test-config';
import { appWithConfig, db, give, owner, pricedConfig, send } from './voyage.integration-fixtures';

// Tarif préférentiel des ligues (5.6, 6.5, #738) au départ d'un navire, contre Supabase local. Chaque test a son monde,
// Kallistè et Elaia ; la ligue de Kallistè et d'Elaia est posée garde levée.
afterAll(() => Promise.all([db.destroy(), owner.destroy()]));

/**
 * 30 de provisions ; droit de port de 41 à ×1,25 à Elaia, moitié détruite ; remise entre membres `discountBps`, ou sans
 * section `leagues` (la configuration initiale en a une depuis #765).
 */
const priced = (discountBps?: number) =>
  appWithConfig((config) => ({
    ...pricedConfig(30, 41, 12_500)(config),
    leagues: discountBps === undefined ? undefined : { portDuesDiscountBps: discountBps },
  }));

/** Ligue de Kallistè et d'Elaia, membres posés garde levée ; rend un moyen d'en faire sortir Elaia. */
async function league(world: Awaited<ReturnType<typeof newWorld>>) {
  const [leagueId, founding, entry] = [randomUUID(), randomUUID(), randomUUID()];
  await owner.transaction().execute(async (trx) => {
    for (const table of ['decrees', 'leagues', 'league_members'])
      await sql`alter table ${sql.table(`game.${table}`)} disable trigger ${sql.ref(`${table}_guard`)}`.execute(
        trx,
      );
    await sql`alter table game.leagues disable trigger leagues_hegemon_member`.execute(trx);
    await sql`insert into game.decrees (id, world_id, city_id, model, params, office_id, proposed_by, proposed_at,
        voting_closes_at, quorum_bps, status, tallied_at, electorate, votes_for, votes_against, applied_at)
      select d.id, ${world.worldId}, d.city, d.model, d.params, o.id, o.house_id, now() - interval '3 days',
        now() - interval '1 day', 0, 'applied', now() - interval '1 day', 0, 0, 0, now() - interval '1 hour'
      from game.offices o, (values (${founding}::uuid, ${world.kalliste}::uuid, 'league_found', '{"name": "Ligue de Délos"}'::jsonb),
        (${entry}::uuid, ${world.elaia}::uuid, 'league_admit', ${JSON.stringify({ joinDecreeId: entry })}::jsonb)) as d (id, city, model, params)
      where o.world_id = ${world.worldId}`.execute(trx);
    await sql`insert into game.leagues (id, world_id, name, hegemon_city_id, founding_decree_id)
      values (${leagueId}, ${world.worldId}, 'Ligue de Délos', ${world.kalliste}, ${founding})`.execute(
      trx,
    );
    await sql`insert into game.league_members (league_id, world_id, city_id, entry_decree_id)
      values (${leagueId}, ${world.worldId}, ${world.kalliste}, ${founding}),
        (${leagueId}, ${world.worldId}, ${world.elaia}, ${entry})`.execute(trx);
    for (const table of ['decrees', 'leagues', 'league_members'])
      await sql`alter table ${sql.table(`game.${table}`)} enable trigger ${sql.ref(`${table}_guard`)}`.execute(
        trx,
      );
    await sql`alter table game.leagues enable trigger leagues_hegemon_member`.execute(trx);
  });
  return async () => {
    await owner.transaction().execute(async (trx) => {
      await sql`alter table game.league_members disable trigger league_members_guard,
        disable trigger league_members_hegemon_member`.execute(trx);
      await sql`update game.league_members set left_at = now(), exit_reason = 'left', exit_decree_id = ${entry}
        where city_id = ${world.elaia}`.execute(trx);
      await sql`alter table game.league_members enable trigger league_members_guard,
        enable trigger league_members_hegemon_member`.execute(trx);
    });
  };
}

describe('voyage.depart : droit de port entre membres d’une ligue', () => {
  it('remise au port d’une autre cité de la même ligue, lue au départ ; ni dans son propre port, ni une fois la cité sortie', async () => {
    const world = await newWorld();
    const coaster = TEST_CONFIG.config.ships.classes.find((row) => row.id === 'coaster');
    /** Un armateur de Kallistè, son caboteur à quai et 100 blés. */
    const shipowner = async () => {
      const player = await world.player(world.kalliste);
      const ship = await send(player.user, 'ship.acquire', {
        classId: 'coaster',
        expectedCostOboles: coaster?.purchaseCostOboles,
      });
      await give(player.houseId, 'wheat', 100, world.kalliste);
      return { ...player, shipId: ship.body.data.shipId as string };
    };
    const [first, second, third] = [await shipowner(), await shipowner(), await shipowner()];
    const depart = (
      expectedCostOboles: number,
      via = priced(2_500),
      { user, shipId } = first,
      [from, to]: [string, string] = [world.kalliste, world.elaia],
    ) =>
      send(
        user,
        'voyage.depart',
        {
          shipId,
          fromCityId: from,
          toCityId: to,
          cargo: [{ goodId: 'wheat', quantity: 10 }],
          expectedCostOboles,
        },
        undefined,
        via,
      );
    const leave = await league(world);
    // Sans section `leagues`, aucune remise : ⌈41 × 1,25⌉ = 52 de droit, 82 en tout.
    expect((await depart(69, priced())).body.error?.code).toBe('PRICE_CHANGED');
    // Remise de 25 % : ⌈52 × 0,75⌉ = 39 de droit, dont 20 détruites et 19 au trésor d'Elaia ; 69 en tout.
    expect((await depart(82)).body.error?.code).toBe('PRICE_CHANGED');
    const sailed = await depart(69);
    expect(sailed.body.data).toMatchObject({
      provisionsOboles: 30,
      portDuesOboles: 39,
      costOboles: 69,
    });
    const lines = await sql<{ key: string | null; city: string | null; amount: string }>`
      select a.system_key as key, a.city_id as city, l.amount from game.ledger_lines l
      join game.ledger_entries e on e.id = l.entry_id join game.accounts a on a.id = l.account_id
      where e.kind = 'voyage.departure' and e.meta->>'voyageId' = ${sailed.body.data.voyageId}
        and l.amount > 0 order by a.system_key`.execute(owner);
    expect(lines.rows).toEqual([
      { key: 'sink_port_dues', city: null, amount: '20' },
      { key: 'sink_voyage_provisions', city: null, amount: '30' },
      { key: null, city: world.elaia, amount: '19' },
    ]);
    // Retour au port de Kallistè, la cité de la maison : pas de remise, ⌈41 × 1⌉ = 41 de droit, 71 en tout.
    await owner.transaction().execute(async (trx) => {
      await sql`alter table game.ships disable trigger ships_guard`.execute(trx);
      await sql`update game.ships set docked_city_id = ${world.elaia} where id = ${second.shipId}`.execute(
        trx,
      );
      await sql`alter table game.ships enable trigger ships_guard`.execute(trx);
    });
    await give(second.houseId, 'wheat', 10, world.elaia);
    const home = [world.elaia, world.kalliste] as [string, string];
    expect((await depart(61, priced(2_500), second, home)).body.error?.code).toBe('PRICE_CHANGED');
    expect((await depart(71, priced(2_500), second, home)).body.data).toMatchObject({
      portDuesOboles: 41,
      costOboles: 71,
    });
    // Elaia sortie de la ligue : un autre navire de Kallistè paie le droit entier.
    await leave();
    expect((await depart(69, priced(2_500), third)).body.error?.code).toBe('PRICE_CHANGED');
    expect((await depart(82, priced(2_500), third)).body.data).toMatchObject({
      portDuesOboles: 52,
      costOboles: 82,
    });
  });
});
