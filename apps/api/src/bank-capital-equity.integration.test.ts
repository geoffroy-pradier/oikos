import { randomUUID } from 'node:crypto';
import { ensureInitialConfig, INITIAL_CONFIG } from '@oikos/config';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { accept, app, codeOf, newBank, offered, vaultOf } from './bank-loan.integration-fixtures';
import { db, fund, give, KALLISTE, newPlayer, owner, send } from './property.integration-fixtures';

// Retrait de capital borné aux fonds propres de la banque (#1402), contre Supabase local : capital minimal de 1 500,
// réserve de 20 % des dépôts (fixtures des prêts gagés). La base date les prêts à l'horloge de la configuration initiale.
beforeAll(() => ensureInitialConfig(db, INITIAL_CONFIG));
afterAll(() => Promise.all([db.destroy(), owner.destroy()]));
const move = (user: string, amount: number, key?: string) =>
  send(user, 'bank.moveCapital', { direction: 'out', amount }, key, app);
/** Une banque de 5 000 de capital où un déposant a versé `deposited` oboles. */
async function bankWithDeposits(deposited: number) {
  const bank = await newBank(5_000);
  const depositor = await newPlayer(KALLISTE);
  await fund(depositor.houseId, deposited);
  const input = { bankId: bank.bankId, amount: deposited, expectedRateBps: 100 };
  expect((await send(depositor.user, 'bank.deposit', input, undefined, app)).status).toBe(200);
  return bank;
}

describe('bank.moveCapital : fonds propres (#1402)', () => {
  it('le capital sort, jamais les dépôts, même au-dessus de la réserve ; le principal prêté compte, pas ses intérêts', async () => {
    const bank = await bankWithDeposits(10_000);
    // Coffre 15 000, réserve 2 000 : 13 000 au-dessus d'elle, mais 5 000 de fonds propres.
    const beyond = await move(bank.user, 5_001);
    expect([codeOf(beyond), beyond.status]).toEqual(['EQUITY_SHORT', 409]);
    expect(beyond.body.error?.message).toContain('5000');
    expect(await vaultOf(bank.bankId)).toBe(15_000);
    // Un prêt de 2 000 (intérêt 20) : le coffre baisse d'autant, les fonds propres restent à 5 000.
    const borrower = await newPlayer(KALLISTE);
    await give(borrower.houseId, 'wheat', 50);
    const done = await accept(borrower.user, await offered(bank.user, borrower.houseId));
    expect(done.status).toBe(200);
    expect(codeOf(await move(bank.user, 5_001))).toBe('EQUITY_SHORT');
    const out = await move(bank.user, 5_000);
    expect(out.body.data).toMatchObject({ direction: 'out', amount: 5_000, vault: 8_000 });
    expect(codeOf(await move(bank.user, 1))).toBe('EQUITY_SHORT');
    // Intérêts et 1 000 de principal remboursés : seuls les intérêts payés sont des fonds propres.
    const loanId = done.body.data.loanId as string;
    expect((await send(borrower.user, 'loan.repay', { loanId, amount: 1_020 })).status).toBe(200);
    expect(await vaultOf(bank.bankId)).toBe(9_020);
    expect(codeOf(await move(bank.user, 21))).toBe('EQUITY_SHORT');
    expect((await move(bank.user, 20)).status).toBe(200);
  });

  it('un prêt en défaut ne compte pas dans les fonds propres', async () => {
    const bank = await bankWithDeposits(10_000);
    const borrower = await newPlayer(KALLISTE);
    await give(borrower.houseId, 'wheat', 50);
    const done = await accept(borrower.user, await offered(bank.user, borrower.houseId));
    expect(done.status).toBe(200);
    // Le prêt de 2 000 passe en défaut, gardes levées par le propriétaire (seule la clôture le fait) : son principal
    // reste dû, mais les fonds propres retombent à 3 000 (13 000 au coffre pour 10 000 dus).
    await owner.transaction().execute(async (trx) => {
      await sql`set local session_replication_role = replica`.execute(trx);
      await sql`update game.loans set status = 'defaulted', defaulted_day = due_day
        where id = ${done.body.data.loanId as string}`.execute(trx);
    });
    const refused = await move(bank.user, 3_001);
    expect(codeOf(refused)).toBe('EQUITY_SHORT');
    // Le message est celui de la commande : elle seule écarte le prêt en défaut, avant la base.
    expect(refused.body.error?.message).toBe('At most 3000 oboles may leave the vault.');
    expect((await move(bank.user, 3_000)).status).toBe(200);
  });

  it('la réserve retient avant les fonds propres quand elle est plus courte', async () => {
    const bank = await newBank(1_600);
    // Sans dépôt, fonds propres 1 600 : la réserve (1 500) seule borne, et le code le dit.
    expect(codeOf(await move(bank.user, 101))).toBe('RESERVE_SHORT');
    expect((await move(bank.user, 100)).status).toBe(200);
  });

  it('deux retraits concurrents des fonds propres entiers : un seul passe ; rejoué, aucun ne sort deux fois', async () => {
    const bank = await bankWithDeposits(10_000);
    const race = await Promise.all([move(bank.user, 5_000), move(bank.user, 5_000)]);
    expect(race.map((reply) => codeOf(reply) ?? 'ok').sort()).toEqual(['EQUITY_SHORT', 'ok']);
    expect(await vaultOf(bank.bankId)).toBe(10_000);
    // Même clé d'idempotence : la réponse rejouée, sans second retrait.
    await send(bank.user, 'bank.moveCapital', { direction: 'in', amount: 300 }, undefined, app);
    const key = randomUUID();
    const first = await move(bank.user, 300, key);
    expect(await move(bank.user, 300, key)).toEqual(first);
    expect(await vaultOf(bank.bankId)).toBe(10_000);
  });
});
