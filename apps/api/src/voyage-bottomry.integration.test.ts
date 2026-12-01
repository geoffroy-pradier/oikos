import { randomUUID } from 'node:crypto';
import { ensureInitialConfig, INITIAL_CONFIG, type GameConfig } from '@oikos/config';
import { dailyCloseAt, gameDayAt } from '@oikos/sim';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  app,
  BOTTOMRY_TERMS,
  bottomry,
  newBank,
  statusOf,
  vaultOf,
  voyageOf,
} from './bank-loan.integration-fixtures';
import { eventsOf } from './property.integration-fixtures';
import {
  balanceOf,
  db,
  depart,
  newShipowner,
  owner,
  voyagesOf,
} from './voyage.integration-fixtures';

// Prêt maritime (#731), contre Supabase local : le départ accepte l'offre garantie par son voyage et verse le principal.
// La base date le prêt à l'horloge de sa configuration en vigueur : celle de la configuration initiale.
beforeAll(() => ensureInitialConfig(db, INITIAL_CONFIG));
afterAll(() => Promise.all([db.destroy(), owner.destroy()]));
const clock = (INITIAL_CONFIG as GameConfig).clock;
/** État, principal, prime, reste dû du prêt de l'offre, et s'il nomme le voyage du navire de l'offre. */
const loanOf = async (offerId: string) =>
  (
    await sql<{ s: string }>`select concat_ws(':', status, principal, interest, outstanding,
        voyage_id = (select v.id from game.voyages v where v.ship_id = (select collateral_ship_id
          from game.bank_loan_offers where id = ${offerId}))) as s
      from game.loans where offer_id = ${offerId}`.execute(owner)
  ).rows[0]?.s ?? null;

describe('voyage.depart avec un prêt maritime', () => {
  it('le départ accepte l’offre et verse le principal dans sa transaction ; rejouable, une fois', async () => {
    const bank = await newBank();
    const player = await newShipowner();
    const offerId = await bottomry(bank.user, player);
    const before = await balanceOf({ houseId: player.houseId });
    const key = randomUUID();
    const done = await depart(player, { bottomryLoan: { offerId, ...BOTTOMRY_TERMS } }, key, app);
    expect(done.status).toBe(200);
    const dueDay = gameDayAt(new Date(), clock) + 10;
    const loan = {
      loanId: expect.any(String),
      offerId,
      bankId: bank.bankId,
      principal: 1_000,
      interest: 10,
      outstanding: 1_010,
      dueDay,
      dueAt: dailyCloseAt(dueDay, clock).toISOString(),
    };
    expect(done.body.data.bottomryLoan).toEqual(loan);
    expect(
      await depart(player, { bottomryLoan: { offerId, ...BOTTOMRY_TERMS } }, key, app),
    ).toEqual(done);
    expect([
      await vaultOf(bank.bankId),
      await balanceOf({ houseId: player.houseId }),
      await statusOf(offerId),
      await loanOf(offerId),
      (await voyagesOf(player.shipId)).length,
    ]).toEqual([4_000, before + 1_000, 'accepted', 'active:1000:10:1010:t', 1]);
    const [event] = await eventsOf(player.houseId, 'LoanOfferAccepted');
    expect(event).toEqual({
      ...loan,
      loanId: done.body.data.bottomryLoan.loanId,
      rateBps: 3_650,
      termDays: 10,
      collateral: voyageOf(player),
      houseId: player.houseId,
      voyageId: done.body.data.voyageId,
    });
  });
});
