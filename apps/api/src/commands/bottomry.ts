import { DEFAULT_DISHONOR_DAYS, type GameConfig } from '@oikos/config';
import type { VoyageDepartInput } from '@oikos/contracts';
import { lockBankVault, type Db } from '@oikos/db';
import {
  bankLendable,
  bankRequiredReserve,
  dailyCloseAt,
  gameDayAt,
  loanInterest,
} from '@oikos/sim';
import { sql } from 'kysely';
import type { CommandResult } from '../registry';
import { dishonorMessage, houseDishonor, refuse } from './loan-borrow';

type Terms = NonNullable<VoyageDepartInput['bottomryLoan']>;
interface Departure {
  houseId: string;
  shipId: string;
  fromCityId: string;
  toCityId: string;
}

/**
 * Prêt maritime (docs/specs/05-economie.md, 5.4 ; #731), première moitié : l'offre que le départ accepte, relue et
 * verrouillée sous le verrou de l'agora que `voyage.depart` tient déjà (après la trésorerie, le navire et les stocks),
 * puis le coffre de sa banque. Refusée, rien ne part : offre inconnue ou fermée, autres conditions que celles vues,
 * garantie qui n'est pas ce voyage (ce navire, cette route), banques fermées, maison sous une marque de déshonneur, ou
 * coffre qui passerait sous la réserve exigée de la configuration en vigueur (`config`, celle de `configAt(now)`).
 */
export async function checkBottomry(
  trx: Db,
  config: GameConfig,
  now: Date,
  departure: Departure,
  terms: Terms,
): Promise<CommandResult<never> | { bankId: string; vaultAccountId: string; borrowedDay: number }> {
  const offer = await trx
    .selectFrom('game.bank_loan_offers')
    .selectAll()
    .where('id', '=', terms.offerId)
    .where('borrower_house_id', '=', departure.houseId)
    .forUpdate()
    .executeTakeFirst();
  if (!offer) return refuse('LOAN_OFFER_NOT_FOUND', 'This house has received no such loan offer.');
  if (offer.status !== 'open') return refuse('LOAN_OFFER_CLOSED', 'This offer is no longer open.');
  if (
    Number(offer.principal) !== terms.principal ||
    offer.rate_bps !== terms.rateBps ||
    offer.term_days !== terms.termDays
  )
    return refuse('LOAN_TERMS_CHANGED', 'The terms of this offer are not those you saw.');
  if (
    offer.collateral_kind !== 'voyage' ||
    offer.collateral_ship_id !== departure.shipId ||
    offer.collateral_city_id !== departure.fromCityId ||
    offer.collateral_to_city_id !== departure.toCityId
  )
    return refuse('LOAN_NOT_FOR_VOYAGE', 'This offer does not secure this voyage.');
  const rules = config.banks;
  if (!rules) return refuse('BANKS_CLOSED', 'No bank may lend in this world.');
  const borrowedDay = gameDayAt(now, config.clock);
  const { mark } = await houseDishonor(
    trx,
    departure.houseId,
    borrowedDay,
    config.templeTreasury?.dishonorDays ?? DEFAULT_DISHONOR_DAYS,
  );
  if (mark.dishonored) return refuse('DISHONORED', dishonorMessage(mark.untilDay));
  const vault = await lockBankVault(trx, offer.bank_id);
  if (!vault) throw new Error(`Bank ${offer.bank_id} has no vault`);
  // Réserve exigée des dépôts que la banque doit, qui ne bougent que sous le verrou de l'agora (#727).
  const owed = await trx
    .selectFrom('game.bank_deposits')
    .select(sql<string>`coalesce(sum(balance), 0)::text`.as('total'))
    .where('bank_id', '=', offer.bank_id)
    .executeTakeFirstOrThrow();
  const lendable = bankLendable(
    BigInt(vault.balance),
    bankRequiredReserve(BigInt(owed.total), rules),
  );
  if (BigInt(terms.principal) > lendable)
    return refuse('RESERVE_SHORT', `This bank may lend at most ${lendable} oboles.`);
  return { bankId: offer.bank_id, vaultAccountId: vault.accountId, borrowedDay };
}

/**
 * Prêt maritime, seconde moitié, une fois le voyage écrit : le principal passe du coffre à la trésorerie (écriture
 * `bank.loan_disburse`), avant que le départ ne la débite, et le prêt naît, qui nomme son voyage ; la base ferme l'offre
 * et vérifie que le voyage est celui de sa garantie, parti maintenant. L'intérêt simple (la prime) est fixé pour toute la
 * durée (`loanInterest`), l'échéance est la clôture `termDays` jours après.
 */
export async function disburseBottomry(
  trx: Db,
  config: GameConfig,
  departure: { worldId: string; houseId: string; treasuryId: string; voyageId: string },
  terms: Terms,
  checked: { bankId: string; vaultAccountId: string; borrowedDay: number },
) {
  const interest = Number(loanInterest(BigInt(terms.principal), terms.rateBps, terms.termDays));
  const dueDay = checked.borrowedDay + terms.termDays;
  const dueAt = dailyCloseAt(dueDay, config.clock);
  const entry = await trx
    .insertInto('game.ledger_entries')
    .values({
      world_id: departure.worldId,
      kind: 'bank.loan_disburse',
      meta: JSON.stringify({
        bankId: checked.bankId,
        houseId: departure.houseId,
        offerId: terms.offerId,
        voyageId: departure.voyageId,
      }),
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  // Le crédit d'abord : la base juge le découvert à chaque ligne insérée.
  await trx
    .insertInto('game.ledger_lines')
    .values([
      { entry_id: entry.id, account_id: departure.treasuryId, amount: terms.principal },
      { entry_id: entry.id, account_id: checked.vaultAccountId, amount: -terms.principal },
    ])
    .execute();
  const loan = await trx
    .insertInto('game.loans')
    .values({
      world_id: departure.worldId,
      lender: 'bank',
      borrower_house_id: departure.houseId,
      principal: terms.principal,
      rate_bps: terms.rateBps,
      term_days: terms.termDays,
      interest,
      borrowed_day: checked.borrowedDay,
      due_day: dueDay,
      due_at: dueAt,
      disbursement_entry_id: entry.id,
      bank_id: checked.bankId,
      offer_id: terms.offerId,
      voyage_id: departure.voyageId,
    })
    .returning(['id', 'outstanding'])
    .executeTakeFirstOrThrow();
  return {
    loanId: loan.id,
    offerId: terms.offerId,
    bankId: checked.bankId,
    principal: terms.principal,
    interest,
    outstanding: Number(loan.outstanding),
    dueDay,
    dueAt: dueAt.toISOString(),
  };
}
