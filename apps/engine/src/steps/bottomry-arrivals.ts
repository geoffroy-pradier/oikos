import { bottomryLoanCancelledSchema, loanRepaidSchema, type DomainEvent } from '@oikos/contracts';
import { lockBankVault, type Db } from '@oikos/db';
import { collectDueLoans } from '@oikos/sim';
import { sql } from 'kysely';
import type { TickStep } from '../tick';

const record = (trx: Db, event: DomainEvent) =>
  trx
    .insertInto('game.domain_events')
    .values({ command_id: null, type: event.type, payload: JSON.stringify(event.payload) })
    .execute();

/**
 * Prêts maritimes à l'arrivée de leur voyage (5.4, #731), juste après `voyageArrivals`, dans la même transaction du
 * tick : les prêts encore en cours des voyages arrivés à l'instant du tick ou avant, que l'arrivée n'a pas encore réglés
 * (écriture qui nomme le voyage) : un prêt n'est réglé qu'une fois à son arrivée, même si l'étape est rejouée, et un
 * voyage déchargé par un moteur sans cette étape l'est au premier tick qui l'a (#731, relecture).
 * Cargaison perdue en mer (`lost_at_sea`, #730) : le prêt s'éteint sans paiement (`game.loan_cancellations`), son reste
 * dû remis ; la banque perd ce qui restait, et `BottomryLoanCancelled` le dit. Un navire sur lest, qui n'a rien à
 * perdre, et un voyage perdu à Némésis (#735), dont la cargaison ne périt pas en mer, ne l'éteignent pas.
 * Sinon le moteur prend sur la trésorerie de l'emprunteur, hors séquestre, ce qu'elle couvre du reste dû, principal et
 * prime, intérêts d'abord (`collectDueLoans`, dans l'ordre des prêts de la maison), tout entier pour le coffre de sa
 * banque, par une écriture `bank.loan_repay` (événement `LoanRepaid`). Ce qui manque suit l'échéance et le défaut du
 * temple (#725) : la clôture le prélève à partir de l'échéance, et le fait passer en défaut, sans saisie.
 * Verrous : l'agora (déjà pris par `voyageArrivals`), les prêts, puis les trésoreries et les coffres par identifiant.
 * Comme `voyageArrivals`, l'étape peut s'interbloquer avec une commande qui ne prend pas le verrou d'agora ; le tick
 * annulé est repris au passage suivant, sans double effet.
 */
export const bottomryArrivals: TickStep = {
  name: 'bottomryArrivals',
  async run({ trx, worldId, scheduledAt }) {
    await sql`select pg_advisory_xact_lock(hashtextextended(${`market:${worldId}`}, 0))`.execute(
      trx,
    );
    const { rows: loans } = await sql<{
      id: string;
      house_id: string;
      bank_id: string;
      voyage_id: string;
      interest_due: string;
      outstanding: string;
      lost: boolean;
      arrived_at: Date;
    }>`select o.id, o.borrower_house_id as house_id, o.bank_id, o.voyage_id, o.interest - o.interest_repaid as interest_due,
        v.arrived_at,
        o.outstanding, exists (select 1 from game.stock_ledger s where s.voyage_id = v.id and s.to_system = 'lost_at_sea') as lost
      from game.loans o join game.voyages v on v.id = o.voyage_id
      where o.world_id = ${worldId} and o.status = 'active' and v.arrived_at <= ${scheduledAt}
        and not exists (select 1 from game.loan_repayments r join game.ledger_entries e on e.id = r.ledger_entry_id
                        where r.loan_id = o.id and e.meta ->> 'voyageId' = v.id::text)
      order by o.borrower_house_id, o.id
      for update of o`.execute(trx);
    const summary = { collected: 0, collectedOboles: 0, cancelled: 0, writtenOff: 0 };
    if (loans.length === 0) return summary;

    for (const loan of loans.filter((one) => one.lost)) {
      await trx
        .insertInto('game.loan_cancellations')
        .values({ world_id: worldId, loan_id: loan.id })
        .execute();
      await record(
        trx,
        bottomryLoanCancelledSchema.parse({
          type: 'BottomryLoanCancelled',
          payload: {
            loanId: loan.id,
            bankId: loan.bank_id,
            houseId: loan.house_id,
            voyageId: loan.voyage_id,
            writtenOff: Number(loan.outstanding),
            arrivedAt: loan.arrived_at.toISOString(),
          },
        }),
      );
      summary.cancelled += 1;
      summary.writtenOff += Number(loan.outstanding);
    }

    const owed = loans.filter((one) => !one.lost);
    if (owed.length === 0) return summary;
    const treasuries = await trx
      .selectFrom('game.accounts')
      .select(['id', 'house_id', 'balance'])
      .where('kind', '=', 'house')
      .where('house_id', 'in', [...new Set(owed.map((loan) => loan.house_id))])
      .orderBy('id')
      .forUpdate()
      .execute();
    const vaults = new Map<string, string>();
    for (const bankId of [...new Set(owed.map((loan) => loan.bank_id))].sort()) {
      const vault = await lockBankVault(trx, bankId);
      if (!vault) throw new Error(`Bank ${bankId} has no vault`);
      vaults.set(bankId, vault.accountId);
    }
    for (const treasury of treasuries) {
      const mine = owed.filter((loan) => loan.house_id === treasury.house_id);
      const taken = collectDueLoans(
        BigInt(treasury.balance),
        mine.map((loan) => ({
          id: loan.id,
          outstanding: BigInt(loan.outstanding),
          interestDue: BigInt(loan.interest_due),
        })),
      );
      for (const [index, collection] of taken.entries()) {
        const loan = mine[index];
        const amount = Number(collection.interest + collection.principal);
        if (!loan || amount === 0) continue;
        const entry = await trx
          .insertInto('game.ledger_entries')
          .values({
            world_id: worldId,
            kind: 'bank.loan_repay',
            meta: JSON.stringify({
              loanId: loan.id,
              houseId: loan.house_id,
              bankId: loan.bank_id,
              voyageId: loan.voyage_id,
            }),
          })
          .returning('id')
          .executeTakeFirstOrThrow();
        await trx
          .insertInto('game.ledger_lines')
          .values([
            { entry_id: entry.id, account_id: treasury.id, amount: -amount },
            { entry_id: entry.id, account_id: vaults.get(loan.bank_id) ?? '', amount },
          ])
          .execute();
        await trx
          .insertInto('game.loan_repayments')
          .values({
            world_id: worldId,
            loan_id: loan.id,
            house_id: loan.house_id,
            interest: Number(collection.interest),
            principal: Number(collection.principal),
            // Un remboursement est du jour de jeu de l'instant de la base, que la base vérifie.
            game_day: sql<number>`game.game_day_at(now())`,
            ledger_entry_id: entry.id,
            kind: 'repay',
          })
          .execute();
        const outstanding = Number(collection.outstanding);
        await record(
          trx,
          loanRepaidSchema.parse({
            type: 'LoanRepaid',
            payload: {
              loanId: loan.id,
              houseId: loan.house_id,
              interest: Number(collection.interest),
              principal: Number(collection.principal),
              outstanding,
              status: outstanding === 0 ? 'repaid' : 'active',
            },
          }),
        );
        summary.collected += 1;
        summary.collectedOboles += amount;
      }
    }
    return summary;
  },
};
