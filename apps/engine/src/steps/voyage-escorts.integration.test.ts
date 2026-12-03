import { ensureInitialConfig, INITIAL_CONFIG } from '@oikos/config';
import { voyageLoss, voyageLossRiskBps } from '@oikos/sim';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  arrive,
  conservation,
  currentTick,
  db,
  lossDrawOf,
  newHouse,
  newWorld,
  owner,
  sail,
  stocks,
  voyageState,
  type World,
} from './voyage-arrivals.integration-fixtures';

// Arrivée d'un convoi escorté (4.6, #740), contre Supabase local : ensemble, et au risque réduit fixé au départ.
beforeAll(() => ensureInitialConfig(db, INITIAL_CONFIG));
afterAll(() => Promise.all([db.destroy(), owner.destroy()]));

/** `count` galères de la maison à quai à Kallistè, posées par le propriétaire. */
const galleys = async (world: World, houseId: string, count: number) =>
  (
    await sql<{ id: string }>`insert into game.ships (world_id, house_id, class_id, docked_city_id)
      select ${world.worldId}, ${houseId}, 'galley', ${world.kalliste} from generate_series(1, ${count})
      returning id`.execute(owner)
  ).rows.map((row) => row.id);
/** Risque d'une route à 100 %, réduit par la meilleure galère du convoi. */
const risk = (escortReductionBps: number) =>
  voyageLossRiskBps({ routeRiskBps: 10_000, stormRiskBps: 0, storm: false, escortReductionBps });

describe('arrivée d’un convoi escorté (#740)', () => {
  it('le navire et ses galères arrivent au même tick, à quai à Elaia ; la cargaison est déchargée, les galères n’ont rien', async () => {
    const world = await newWorld();
    const { houseId, shipIds } = await newHouse(world);
    const [lead] = shipIds as [string];
    const escorts = await galleys(world, houseId, 2);
    const tick = currentTick(1);
    const voyageId = await sail(
      world,
      houseId,
      lead,
      new Date(tick.getTime() - 60_000),
      { wheat: 30 },
      0,
      escorts,
    );

    expect(await arrive(world, tick)).toEqual({ voyages: 3, units: 30 });
    expect(await stocks(world, houseId)).toEqual({
      kalliste: { wheat: 70, olive_oil: 50 },
      elaia: { wheat: 30 },
    });
    const { rows } = await sql<{ id: string; ship_id: string }>`select id, ship_id from game.voyages
      where escorted_voyage_id = ${voyageId} order by ship_id`.execute(owner);
    expect(rows.map((row) => row.ship_id)).toEqual([...escorts].sort());
    for (const id of [voyageId, ...rows.map((row) => row.id)]) {
      const state = await voyageState(id);
      expect([state.arrived_at, state.docked_city_id]).toEqual([tick, world.elaia]);
      expect(state.events.map((event) => (event.payload as { cargo: unknown }).cargo)).toEqual([
        id === voyageId ? [{ goodId: 'wheat', quantity: 30 }] : [],
      ]);
    }
    expect(await conservation(world)).toBe(true);
    // Rejouer le tick ne décharge rien deux fois, ni n'arrive à nouveau.
    expect(await arrive(world, tick)).toEqual({ voyages: 0, units: 0 });
  });

  it('réduction du risque : une escorte pleine sauve une cargaison qu’une route sûre de la perdre emporte sans elle', async () => {
    const world = await newWorld();
    const { houseId, shipIds } = await newHouse(world, 3);
    const [alone, guarded, halved] = shipIds as [string, string, string];
    const escorts = await galleys(world, houseId, 2);
    const tick = currentTick(1);
    const due = new Date(tick.getTime() - 60_000);
    expect([risk(0), risk(10_000), risk(5_000)]).toEqual([10_000, 0, 5_000]);
    const lost = await sail(world, houseId, alone, due, { wheat: 10 }, risk(0));
    const saved = await sail(world, houseId, guarded, due, { wheat: 20 }, risk(10_000), [
      escorts[0] ?? '',
    ]);
    const drawn = await sail(world, houseId, halved, due, { olive_oil: 5 }, risk(5_000), [
      escorts[1] ?? '',
    ]);
    const halvedLost = voyageLoss({ drawSeed: (await lossDrawOf(drawn)).drawSeed, riskBps: 5_000 });

    const summary = await arrive(world, tick);
    expect(summary).toMatchObject({ voyages: 5, lostVoyages: halvedLost ? 2 : 1 });
    expect(await stocks(world, houseId)).toEqual({
      kalliste: { wheat: 70, olive_oil: 45 },
      elaia: halvedLost ? { wheat: 20 } : { wheat: 20, olive_oil: 5 },
    });
    const losses = await sql<{
      voyage: string;
    }>`select payload->>'voyageId' as voyage from game.domain_events
      where type = 'CargoLostAtSea' and payload->>'voyageId' = any(${[lost, saved, drawn]}::text[])`.execute(
      owner,
    );
    expect(losses.rows.map((row) => row.voyage).sort()).toEqual(
      (halvedLost ? [lost, drawn] : [lost]).sort(),
    );
    // Les galères arrivent avec leur navire, perdu ou non.
    for (const galley of escorts)
      expect(
        (
          await owner
            .selectFrom('game.ships')
            .select('docked_city_id')
            .where('id', '=', galley)
            .executeTakeFirstOrThrow()
        ).docked_city_id,
      ).toBe(world.elaia);
    expect(await conservation(world)).toBe(true);
  });

  it('Némésis ignore l’escorte (#1152) : un voyage escorté condamné perd toute sa cargaison, même sans risque en mer', async () => {
    const world = await newWorld();
    const { houseId, shipIds } = await newHouse(world);
    const [lead] = shipIds as [string];
    const escorts = await galleys(world, houseId, 2);
    const tick = currentTick(1);
    const due = new Date(tick.getTime() - 60_000);
    // Escorte pleine : aucun risque en mer, aucun tirage ne la perdrait.
    const voyageId = await sail(world, houseId, lead, due, { wheat: 30 }, risk(10_000), escorts);
    // Présage frappé par la clôture (7.2, #735), posé gardes levées.
    await owner.transaction().execute(async (trx) => {
      await sql`set local session_replication_role = replica`.execute(trx);
      await sql`insert into game.nemesis_omens (world_id, house_id, model, text_fr, text_en, omen_day, due_day, outcome,
          settled_day, settled_at, relief, voyage_id)
        values (${world.worldId}, ${houseId}, 'ship_lost', 'Présage', 'Omen', 1, 2, 'struck', 2, now(), 1, ${voyageId})`.execute(
        trx,
      );
    });
    expect(await arrive(world, tick)).toMatchObject({
      voyages: 3,
      units: 0,
      nemesisVoyages: 1,
      nemesisUnits: 30,
    });
    expect(await stocks(world, houseId)).toEqual({
      kalliste: { wheat: 70, olive_oil: 50 },
      elaia: {},
    });
    const { rows } = await sql<{ quantity: string }>`select quantity from game.stock_ledger
      where voyage_id = ${voyageId} and from_system = 'in_transit' and to_system = 'nemesis'`.execute(
      owner,
    );
    expect(rows.map((row) => Number(row.quantity))).toEqual([30]);
    // Le navire et ses galères accostent ensemble, à vide.
    for (const shipId of [lead, ...escorts])
      expect(
        (
          await owner
            .selectFrom('game.ships')
            .select('docked_city_id')
            .where('id', '=', shipId)
            .executeTakeFirstOrThrow()
        ).docked_city_id,
      ).toBe(world.elaia);
  });
});
