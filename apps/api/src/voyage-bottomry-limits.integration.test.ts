import { randomUUID } from 'node:crypto';
import { ensureInitialConfig, INITIAL_CONFIG } from '@oikos/config';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  app,
  BOTTOMRY_TERMS,
  bottomry,
  codeOf,
  newBank,
  offer,
  RULES,
  statusOf,
  vaultOf,
  voyageOf,
  withBanks,
} from './bank-loan.integration-fixtures';
import { fund } from './property.integration-fixtures';
import { TEST_CONFIG } from './test-config';
import {
  appWithConfig,
  balanceOf,
  db,
  depart,
  ELAIA,
  HALOS,
  KALLISTE,
  newShipowner,
  owner,
  pricedConfig,
  send,
  untouched,
  voyagesOf,
} from './voyage.integration-fixtures';

// Prêt maritime (#731), contre Supabase local : le principal paie le départ ; refus, réserve, déshonneur, concurrence.
beforeAll(() => ensureInitialConfig(db, INITIAL_CONFIG));
afterAll(() => Promise.all([db.destroy(), owner.destroy()]));

describe('voyage.depart avec un prêt maritime : refus et limites', () => {
  it('le principal paie le départ qu’une trésorerie vide ne paierait pas', async () => {
    const bank = await newBank();
    const player = await newShipowner();
    const offerId = await bottomry(bank.user, player);
    const treasury = await balanceOf({ houseId: player.houseId });
    // Provisions de la trésorerie plus 500 : sans prêt, le départ n'est pas payé.
    const priced = appWithConfig((config) => ({
      ...pricedConfig(treasury + 500)(config),
      banks: RULES,
    }));
    const cost = { expectedCostOboles: treasury + 500 };
    expect(codeOf(await depart(player, cost, undefined, priced))).toBe('INSUFFICIENT_FUNDS');
    const done = await depart(
      player,
      { ...cost, bottomryLoan: { offerId, ...BOTTOMRY_TERMS } },
      undefined,
      priced,
    );
    expect(done.status).toBe(200);
    expect(await balanceOf({ houseId: player.houseId })).toBe(500);
  });

  it('la réserve exigée et la marque de déshonneur refusent le prêt, et le départ', async () => {
    const bank = await newBank(2_000);
    const player = await newShipowner();
    // Coffre de 2 000, réserve de 1 500 : 500 au plus.
    const big = await bottomry(bank.user, player);
    const balance = await balanceOf({ houseId: player.houseId });
    const reply = await depart(
      player,
      { bottomryLoan: { offerId: big, ...BOTTOMRY_TERMS } },
      undefined,
      app,
    );
    expect(reply.body.error).toEqual({
      code: 'RESERVE_SHORT',
      message: 'This bank may lend at most 500 oboles.',
    });
    const temple = await send(
      player.user,
      'loan.borrowFromTemple',
      { principal: 100, termDays: 7, expectedRateBps: 1_000 },
      undefined,
      app,
    );
    await owner.transaction().execute(async (trx) => {
      await sql`set local session_replication_role = replica`.execute(trx);
      await sql`update game.loans set status = 'defaulted', defaulted_day = due_day
        where id = ${temple.body.data.loanId as string}`.execute(trx);
    });
    const small = await bottomry(bank.user, player, { principal: 100 });
    const marked = await depart(
      player,
      { bottomryLoan: { offerId: small, ...BOTTOMRY_TERMS, principal: 100 } },
      undefined,
      app,
    );
    expect(codeOf(marked)).toBe('DISHONORED');
    await untouched(player, balance + 100);
    expect(await vaultOf(bank.bankId)).toBe(2_000);
  });

  it('un départ et un retrait de l’offre en même temps : l’un des deux seulement', async () => {
    const bank = await newBank();
    const player = await newShipowner();
    const offerId = await bottomry(bank.user, player);
    const [departed, withdrawn] = await Promise.all([
      depart(player, { bottomryLoan: { offerId, ...BOTTOMRY_TERMS } }, undefined, app),
      send(bank.user, 'bank.withdrawOffer', { offerId }, undefined, app),
    ]);
    const outcome = [departed.status === 200, withdrawn.status === 200];
    expect(outcome.filter(Boolean)).toHaveLength(1);
    if (departed.status === 200) {
      expect(codeOf(withdrawn)).toBe('OFFER_CLOSED');
      expect(await vaultOf(bank.bankId)).toBe(4_000);
    } else {
      expect(codeOf(departed)).toBe('LOAN_OFFER_CLOSED');
      expect(await vaultOf(bank.bankId)).toBe(5_000);
      expect(await voyagesOf(player.shipId)).toEqual([]);
    }
  });

  it('refusé sans rien payer ni faire partir : offre absente, fermée, autre navire, autre route, autres conditions', async () => {
    const bank = await newBank();
    const player = await newShipowner();
    const other = await newShipowner();
    const price =
      TEST_CONFIG.config.ships.classes.find((row) => row.id === 'coaster')?.purchaseCostOboles ?? 0;
    await fund(player.houseId, price);
    const second = await send(player.user, 'ship.acquire', {
      classId: 'coaster',
      expectedCostOboles: price,
    });
    const after = await balanceOf({ houseId: player.houseId });
    const forSecond = await bottomry(bank.user, player, {
      collateral: voyageOf(player, ELAIA, second.body.data.shipId as string),
    });
    const toHalos = await bottomry(bank.user, player, { collateral: voyageOf(player, HALOS) });
    const withdrawn = await bottomry(bank.user, player);
    await send(bank.user, 'bank.withdrawOffer', { offerId: withdrawn }, undefined, app);
    const forOther = await bottomry(bank.user, other);
    const stock = (
      await offer(bank.user, player.houseId, {
        ...BOTTOMRY_TERMS,
        collateral: { kind: 'stock', cityId: KALLISTE, goodId: 'wheat', quantity: 10 },
      })
    ).body.data.offerId as string;
    const good = await bottomry(bank.user, player);
    const withLoan = (offerId: string, patch = {}, via = app) =>
      depart(player, { bottomryLoan: { offerId, ...BOTTOMRY_TERMS, ...patch } }, undefined, via);
    const cases: [string, ReturnType<typeof depart>][] = [
      ['LOAN_OFFER_NOT_FOUND', withLoan(randomUUID())],
      ['LOAN_OFFER_NOT_FOUND', withLoan(forOther)],
      ['LOAN_OFFER_CLOSED', withLoan(withdrawn)],
      ['LOAN_NOT_FOR_VOYAGE', withLoan(forSecond)],
      ['LOAN_NOT_FOR_VOYAGE', withLoan(toHalos)],
      ['LOAN_NOT_FOR_VOYAGE', withLoan(stock)],
      ['LOAN_TERMS_CHANGED', withLoan(good, { principal: 999 })],
      ['LOAN_TERMS_CHANGED', withLoan(good, { termDays: 11 })],
      ['BANKS_CLOSED', withLoan(good, {}, withBanks(null))],
    ];
    for (const [code, reply] of cases) expect(codeOf(await reply)).toBe(code);
    await untouched(player, after);
    expect([await vaultOf(bank.bankId), await statusOf(good), await statusOf(stock)]).toEqual([
      5_000,
      'open',
      'open',
    ]);
  });
});
