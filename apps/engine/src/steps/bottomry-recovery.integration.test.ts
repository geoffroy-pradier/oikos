import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bottomryArrivals } from './bottomry-arrivals';
import {
  arrive,
  close,
  db,
  eventsOf,
  newVoyage,
  owner,
  setup,
  stateOf,
  today,
} from './bottomry.integration-fixtures';
import { voyageArrivals } from './voyage-arrivals';
import { currentTick } from './voyage-arrivals.integration-fixtures';

// Prêt maritime d'un voyage déchargé par un moteur sans l'étape `bottomryArrivals` (#731, relecture) : la clôture ne
// le règle pas à sa place, et le premier tick qui a l'étape le règle, une fois.
beforeAll(setup);
afterAll(() => Promise.all([db.destroy(), owner.destroy()]));
const STEPS = [voyageArrivals, bottomryArrivals];

describe('prêt maritime d’un voyage arrivé sans l’étape de l’arrivée (#731)', () => {
  it('cargaison perdue : la clôture ne le prélève ni ne le met en défaut ; le tick suivant l’éteint', async () => {
    const tick = currentTick(2);
    const { world, borrower, voyageId } = await newVoyage({
      treasury: 2_000,
      arrivesAt: new Date(tick.getTime() - 60_000),
      lossRiskBps: 10_000,
      aged: true,
    });
    await arrive(world, tick);
    expect((await close(world.worldId, today() - 3)).status).toBe('done');
    expect(await stateOf(world.worldId)).toBe('active:1100:0:-:2000:4000');
    expect(await eventsOf(borrower, 'LoanDefaulted')).toEqual([]);
    expect(await arrive(world, currentTick(1), STEPS)).toMatchObject({ cancelled: 1 });
    expect(await stateOf(world.worldId)).toBe('repaid:0:1100:-:2000:4000');
    expect(await eventsOf(borrower, 'BottomryLoanCancelled')).toEqual([
      expect.objectContaining({ voyageId, writtenOff: 1_100, arrivedAt: tick.toISOString() }),
    ]);
    expect(await arrive(world, currentTick(), STEPS)).toMatchObject({ collected: 0, cancelled: 0 });
  });

  it('arrivé avec sa cargaison : le tick suivant prélève principal et prime, une fois', async () => {
    const tick = currentTick(2);
    const { world } = await newVoyage({
      treasury: 2_000,
      arrivesAt: new Date(tick.getTime() - 60_000),
    });
    await arrive(world, tick);
    expect(await stateOf(world.worldId)).toBe('active:1100:0:-:2000:4000');
    expect(await arrive(world, currentTick(1), STEPS)).toMatchObject({ collected: 1 });
    expect(await stateOf(world.worldId)).toBe('repaid:0:0:-:900:5100');
    expect(await arrive(world, currentTick(), STEPS)).toMatchObject({ collected: 0 });
  });
});
