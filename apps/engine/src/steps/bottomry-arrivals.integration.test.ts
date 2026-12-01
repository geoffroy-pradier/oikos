import { createConfigLoader } from '@oikos/config';
import { tickIndexAt, tickStart } from '@oikos/sim';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runTick } from '../tick';
import { TICK_STEPS } from '../tick-steps';
import { bottomryArrivals } from './bottomry-arrivals';
import {
  arrive,
  credit,
  db,
  eventsOf,
  newVoyage,
  one,
  owner,
  setup,
  stateOf,
} from './bottomry.integration-fixtures';
import { voyageArrivals } from './voyage-arrivals';
import { currentTick, TICK_MINUTES } from './voyage-arrivals.integration-fixtures';

// Prêts maritimes à l'arrivée de leur voyage (#731), contre Supabase local. Chaque test a son monde.
beforeAll(setup);
afterAll(() => Promise.all([db.destroy(), owner.destroy()]));
/** Les deux étapes de l'arrivée, dans l'ordre du tick. */
const STEPS = [voyageArrivals, bottomryArrivals];
/** Monnaie des maisons, coffres compris, et robinets : leur somme ne change qu'au robinet de départ. */
const money = (worldId: string) =>
  one(sql`select sum(balance)::text as s from game.accounts where world_id = ${worldId}`);

describe('prêt maritime à l’arrivée (#731)', () => {
  it('arrivée payée : principal et prime vont au coffre, une fois', async () => {
    const tick = currentTick(1);
    const { world, borrower, voyageId } = await newVoyage({
      treasury: 2_000,
      arrivesAt: new Date(tick.getTime() - 60_000),
    });
    const before = await money(world.worldId);
    expect(await arrive(world, tick, STEPS)).toEqual({
      collected: 1,
      collectedOboles: 1_100,
      cancelled: 0,
      writtenOff: 0,
    });
    expect(await stateOf(world.worldId)).toBe('repaid:0:0:-:900:5100');
    expect(await eventsOf(borrower, 'LoanRepaid')).toEqual([
      expect.objectContaining({
        interest: 100,
        principal: 1_000,
        outstanding: 0,
        status: 'repaid',
      }),
    ]);
    expect(
      await one(sql`select e.kind || ':' || (e.meta->>'voyageId') as s from game.loan_repayments r
        join game.ledger_entries e on e.id = r.ledger_entry_id join game.loans o on o.id = r.loan_id
        where o.world_id = ${world.worldId}`),
    ).toBe(`bank.loan_repay:${voyageId}`);
    // Rejouée au même instant, l'arrivée ne trouve rien à régler.
    expect(await arrive(world, tick, STEPS)).toEqual({
      collected: 0,
      collectedOboles: 0,
      cancelled: 0,
      writtenOff: 0,
    });
    expect(await money(world.worldId)).toBe(before);
  });

  it('arrivée impayée : ce que la trésorerie couvre, une fois ; le reste reste dû', async () => {
    const tick = currentTick(1);
    const { world, borrower } = await newVoyage({
      treasury: 300,
      arrivesAt: new Date(tick.getTime() - 60_000),
    });
    expect(await arrive(world, tick, STEPS)).toMatchObject({ collected: 1, collectedOboles: 300 });
    // La prime d'abord : 100 de prime, 200 de principal ; la trésorerie est vide.
    expect(await stateOf(world.worldId)).toBe('active:800:0:-:0:4300');
    expect(await eventsOf(borrower, 'LoanRepaid')).toEqual([
      expect.objectContaining({
        interest: 100,
        principal: 200,
        outstanding: 800,
        status: 'active',
      }),
    ]);
    // Rejouée, même avec de quoi payer, l'arrivée ne prélève rien de plus : le reste suit l'échéance.
    await credit(world.worldId, borrower, 50);
    expect(await arrive(world, tick, STEPS)).toMatchObject({ collected: 0 });
    await credit(world.worldId, borrower, -50);
    // Le reste suit l'échéance et le défaut du temple (bottomry-close.integration.test.ts).
    expect(await stateOf(world.worldId)).toBe('active:800:0:-:0:4300');
  });

  it('cargaison perdue : le prêt s’éteint sans paiement, la banque perd son principal ; deux moteurs, une fois', async () => {
    const index = tickIndexAt(new Date(), TICK_MINUTES) - 1;
    const scheduledAt = tickStart(index, TICK_MINUTES);
    const { world, borrower, bankId, voyageId } = await newVoyage({
      treasury: 2_000,
      arrivesAt: scheduledAt,
      lossRiskBps: 10_000,
    });
    const before = await money(world.worldId);
    const active = await createConfigLoader(db).at(new Date());
    const request = {
      worldId: world.worldId,
      index,
      scheduledAt,
      config: { at: async () => active, byId: async () => active },
      steps: TICK_STEPS,
      now: () => new Date(),
    };
    const both = await Promise.all([runTick(db, request), runTick(db, request)]);
    expect(both.map((outcome) => outcome.status).sort()).toEqual(['done', 'skipped']);
    expect(await stateOf(world.worldId)).toBe('repaid:0:1100:-:2000:4000');
    const types = (
      await sql<{ type: string }>`select type from game.domain_events
        where payload->>'houseId' = ${borrower} order by seq`.execute(owner)
    ).rows.map((row) => row.type);
    expect(types).toEqual(['VoyageArrived', 'CargoLostAtSea', 'BottomryLoanCancelled']);
    const [cancelled] = await eventsOf(borrower, 'BottomryLoanCancelled');
    expect(cancelled).toEqual({
      loanId: expect.any(String),
      bankId,
      houseId: borrower,
      voyageId,
      writtenOff: 1_100,
      arrivedAt: scheduledAt.toISOString(),
    });
    expect(await eventsOf(borrower, 'LoanRepaid')).toEqual([]);
    expect(await money(world.worldId)).toBe(before);
    // Plus tard, l'arrivée ne le touche plus.
    expect(await arrive(world, currentTick(), STEPS)).toMatchObject({ collected: 0, cancelled: 0 });
    expect(await stateOf(world.worldId)).toBe('repaid:0:1100:-:2000:4000');
  });

  it('voyage perdu à Némésis au risque plein : la cargaison ne périt pas en mer, le prêt se rembourse', async () => {
    const tick = currentTick(1);
    const { world, borrower, voyageId } = await newVoyage({
      treasury: 2_000,
      arrivesAt: new Date(tick.getTime() - 60_000),
      lossRiskBps: 10_000,
    });
    // Présage frappé par la clôture (#735), posé gardes levées.
    await owner.transaction().execute(async (trx) => {
      await sql`set local session_replication_role = replica`.execute(trx);
      await sql`insert into game.nemesis_omens (world_id, house_id, model, text_fr, text_en, omen_day, due_day, outcome,
          settled_day, settled_at, relief, voyage_id)
        values (${world.worldId}, ${borrower}, 'ship_lost', 'Présage', 'Omen', 1, 2, 'struck', 2, now(), 1, ${voyageId})`.execute(
        trx,
      );
    });
    expect(await arrive(world, tick, STEPS)).toMatchObject({ collected: 1, cancelled: 0 });
    expect(await stateOf(world.worldId)).toBe('repaid:0:0:-:900:5100');
    expect(await eventsOf(borrower, 'BottomryLoanCancelled')).toEqual([]);
  });

  it('navire sur lest au risque plein : rien n’est perdu, le prêt se rembourse', async () => {
    const tick = currentTick(1);
    const { world } = await newVoyage({
      treasury: 2_000,
      arrivesAt: new Date(tick.getTime() - 60_000),
      lossRiskBps: 10_000,
      cargo: 0,
    });
    expect(await arrive(world, tick, STEPS)).toMatchObject({ collected: 1, cancelled: 0 });
    expect(await stateOf(world.worldId)).toBe('repaid:0:0:-:900:5100');
  });
});
