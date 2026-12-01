import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  arrive,
  close,
  credit,
  db,
  eventsOf,
  LOSS,
  newVoyage,
  one,
  owner,
  setup,
  stateOf,
  today,
} from './bottomry.integration-fixtures';
import { currentTick } from './voyage-arrivals.integration-fixtures';

// Prêt maritime à la clôture (#731) : en mer, il attend son voyage ; arrivé, il suit l'échéance du temple, sans saisie.
beforeAll(setup);
afterAll(() => Promise.all([db.destroy(), owner.destroy()]));

/** Le service écrit `statement` sur le prêt du monde : rend le message de refus de la base, ou `null`. */
const refusal = async (worldId: string, statement: (loanId: string, day: number) => string) => {
  const loanId = await one(sql`select id::text as s from game.loans where world_id = ${worldId}`);
  return sql
    .raw(statement(loanId ?? '', today()))
    .execute(db)
    .then(
      () => null,
      (error: Error) => error.message,
    );
};
const seize = (worldId: string) => (loanId: string, day: number) =>
  `insert into game.loan_seizures (world_id, loan_id, game_day) values ('${worldId}', '${loanId}', ${day})`;
const collect = (worldId: string) => (loanId: string, day: number) =>
  `insert into game.loan_repayments (world_id, loan_id, house_id, interest, principal, game_day, ledger_entry_id, kind)
   select '${worldId}', id, borrower_house_id, 1, 0, ${day}, disbursement_entry_id, 'collect' from game.loans where id = '${loanId}'`;

describe('prêt maritime à la clôture (#731)', () => {
  it('en mer, échu : la clôture ne le prélève pas, il ne passe pas en défaut, et la base refuse saisie et prélèvement', async () => {
    const { world, borrower } = await newVoyage({
      treasury: 0,
      arrivesAt: new Date(Date.now() + 3_600_000),
      aged: true,
    });
    await credit(world.worldId, borrower, 50);
    const closed = await close(world.worldId, today() - 3);
    // Sa Timè est verrouillée avant l'agora, au cas où le voyage arriverait entre-temps.
    expect([closed.status, closed.summary['loanDefaultLocks']]).toEqual(['done', { houses: 1 }]);
    expect(await stateOf(world.worldId)).toBe('active:1100:0:-:50:4000');
    expect(await eventsOf(borrower, 'LoanDefaulted')).toEqual([]);
    expect(await refusal(world.worldId, seize(world.worldId))).toBe(
      'a bottomry loan has no collateral to seize',
    );
    expect(await refusal(world.worldId, collect(world.worldId))).toBe(
      'a bottomry loan is collected once its voyage has arrived',
    );
  });

  it('arrivé et impayé : prélevé à l’échéance, en défaut sans saisie, puis prélevé aux clôtures suivantes', async () => {
    const tick = currentTick(1);
    const { world, borrower } = await newVoyage({
      treasury: 300,
      arrivesAt: new Date(tick.getTime() - 60_000),
      aged: true,
    });
    await arrive(world, tick);
    expect(await refusal(world.worldId, seize(world.worldId))).toBe(
      'a bottomry loan has no collateral to seize',
    );
    expect((await close(world.worldId, today() - 3)).status).toBe('done');
    // La prime d'abord : 100 de prime, 200 de principal, pour le coffre ; le reste dû passe en défaut.
    expect(await stateOf(world.worldId)).toBe(`defaulted:800:0:${today() - 3}:0:4300`);
    expect(await eventsOf(borrower, 'LoanCollected')).toEqual([
      expect.objectContaining({ interest: 100, principal: 200, outstanding: 800 }),
    ]);
    expect(await eventsOf(borrower, 'LoanDefaulted')).toEqual([
      expect.objectContaining({ lender: 'bank', outstanding: 800, honorLost: LOSS }),
    ]);
    expect(await eventsOf(borrower, 'CollateralSeized')).toEqual([]);
    expect(
      await one(sql`select count(*)::text as s from game.loan_seizures z join game.loans o on o.id = z.loan_id
        where o.world_id = ${world.worldId}`),
    ).toBe('0');
    expect(await refusal(world.worldId, seize(world.worldId))).toBe(
      'a seizure settles an outstanding bank loan',
    );
    await credit(world.worldId, borrower, 1_000);
    expect((await close(world.worldId, today() - 2)).status).toBe('done');
    expect(await stateOf(world.worldId)).toBe(`repaid:0:0:${today() - 3}:200:5100`);
  });
});
