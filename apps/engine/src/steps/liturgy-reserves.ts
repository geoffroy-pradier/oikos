import type { GameConfig } from '@oikos/config';
import { domainEventSchema, type DomainEvent } from '@oikos/contracts';
import { lockBankVault, type Db } from '@oikos/db';
import { cancelLockedOrders } from '@oikos/operations';
import {
  bankRequiredReserve,
  bankWithdrawableCapital,
  drawInOrder,
  ordersToRelease,
} from '@oikos/sim';
import { sql } from 'kysely';

/** Ce qu'une maison a ramené à sa trésorerie pour un prélèvement d'office, en oboles. */
export interface Drawn {
  /** Séquestre des ordres d'achat annulés. */
  escrow: bigint;
  /** Dépôts retirés des banques et capital retiré du coffre de sa banque. */
  banks: bigint;
}

const record = (trx: Db, events: readonly DomainEvent[]) =>
  events.length === 0
    ? Promise.resolve()
    : trx
        .insertInto('game.domain_events')
        .values(
          // Chaque événement passe par son schéma, comme `LiturgyLevied`.
          events.map((event) => {
            const { type, payload } = domainEventSchema.parse(event);
            return { command_id: null, type, payload: JSON.stringify(payload) };
          }),
        )
        .execute()
        .then(() => undefined);

/** Écriture de banque à deux lignes, de `from` à `to`, qui nomme sa banque et sa cause ; le crédit d'abord. */
async function post(
  trx: Db,
  worldId: string,
  kind: 'bank.withdraw' | 'bank.capital_out',
  bankId: string,
  from: string,
  to: string,
  amount: number,
) {
  const entry = await trx
    .insertInto('game.ledger_entries')
    .values({ world_id: worldId, kind, meta: JSON.stringify({ bankId, cause: 'liturgy.levy' }) })
    .returning('id')
    .executeTakeFirstOrThrow();
  await trx
    .insertInto('game.ledger_lines')
    .values([
      { entry_id: entry.id, account_id: to, amount },
      { entry_id: entry.id, account_id: from, amount: -amount },
    ])
    .execute();
  return entry.id;
}

/**
 * Réserves de la fortune liquide qu'un prélèvement d'office ramène à la trésorerie d'une maison dont la trésorerie ne
 * couvre pas le dû (6.4, #1029) : ce que la maison pourrait elle-même y ramener, dans l'ordre de l'assiette du dû
 * (`game.house_liquid_wealth`), jusqu'à couvrir le manque `shortfall`.
 * D'abord le séquestre : ses ordres d'achat ouverts, les plus récents d'abord (instant de pose, puis identifiant),
 * annulés en entier comme par `market.cancelOrder` (`ordersToRelease`, écriture `market.escrow_release`,
 * `OrderCancelled`).
 * Puis ses dépôts, banque par banque dans l'ordre des identifiants, chacun dans la limite de ce que le coffre contient,
 * comme par `bank.withdraw` (écriture `bank.withdraw` et son mouvement, `BankWithdrawn`).
 * Enfin, avec une section `banks`, le capital de sa banque au-dessus de la réserve exigée, comme par
 * `bank.moveCapital` (écriture `bank.capital_out`, `BankCapitalMoved`), au plus le coffre au-delà des dépôts qu'elle
 * doit, ce que l'assiette compte : jamais la couverture des déposants.
 * Les stocks, les cargaisons et les biens n'y sont pas : ils ne comptent pas dans l'assiette.
 * Verrous, sous l'agora et après la trésorerie, que l'appelant tient : les ordres, puis chaque coffre et son dépôt, puis
 * le coffre de sa banque, dans l'ordre de `market.cancelOrder` et des commandes de banque.
 */
export async function drawLiquidReserves(
  trx: Db,
  context: { worldId: string; houseId: string; shortfall: bigint; config: GameConfig },
): Promise<Drawn> {
  const { worldId, houseId, config } = context;
  const drawn: Drawn = { escrow: 0n, banks: 0n };
  if (context.shortfall <= 0n) return drawn;
  const events: DomainEvent[] = [];
  const orders = await trx
    .selectFrom('game.orders')
    .select(['id', 'world_id', 'house_id', 'city_id', 'good_id', 'side', 'price', 'remaining'])
    .where('house_id', '=', houseId)
    .where('side', '=', 'buy')
    .where('status', '=', 'open')
    .orderBy('created_at')
    .orderBy('id')
    .forUpdate()
    .execute();
  const released = ordersToRelease(
    context.shortfall,
    orders
      .map((order) => ({ ...order, escrow: BigInt(order.price) * BigInt(order.remaining) }))
      .reverse(),
  );
  await cancelLockedOrders(
    trx,
    released,
    (event) => events.push(event),
    () => ({ houseId, cause: 'liturgy.levy' }),
  );
  drawn.escrow = released.reduce((sum, order) => sum + order.escrow, 0n);
  const shortfall = context.shortfall - drawn.escrow;
  if (shortfall > 0n) {
    const treasury = await trx
      .selectFrom('game.accounts')
      .select('id')
      .where('house_id', '=', houseId)
      .where('kind', '=', 'house')
      .executeTakeFirstOrThrow();
    // Les dépôts : chaque coffre verrouillé, puis le dépôt, comme `bank.withdraw`.
    const deposits = [];
    for (const { bank_id: bankId } of await trx
      .selectFrom('game.bank_deposits')
      .select('bank_id')
      .where('house_id', '=', houseId)
      .where('balance', '>', '0')
      .orderBy('bank_id')
      .execute()) {
      const vault = await lockBankVault(trx, bankId);
      if (!vault) throw new Error(`Bank ${bankId} has no vault`);
      const deposit = await trx
        .selectFrom('game.bank_deposits')
        .select(['id', 'balance'])
        .where('bank_id', '=', bankId)
        .where('house_id', '=', houseId)
        .forUpdate()
        .executeTakeFirstOrThrow();
      const [balance, cash] = [BigInt(deposit.balance), BigInt(vault.balance)];
      deposits.push({ bankId, vault, deposit, available: balance < cash ? balance : cash });
    }
    // Le capital de sa banque que `bank.moveCapital` laisserait retirer, au-dessus de la réserve exigée, et jamais plus
    // que ce que l'assiette du dû en compte, le coffre au-delà des dépôts qu'elle doit (`house_liquid_wealth`).
    const own = config.banks
      ? await trx
          .selectFrom('game.banks')
          .select('id')
          .where('house_id', '=', houseId)
          .executeTakeFirst()
      : undefined;
    let capital:
      | { bankId: string; accountId: string; vault: bigint; reserve: bigint; owed: bigint }
      | undefined;
    if (own && config.banks) {
      const vault = await lockBankVault(trx, own.id);
      if (!vault) throw new Error(`Bank ${own.id} has no vault`);
      const owed = await trx
        .selectFrom('game.bank_deposits')
        .select(sql<string>`coalesce(sum(balance), 0)::text`.as('total'))
        .where('bank_id', '=', own.id)
        .executeTakeFirstOrThrow();
      const reserve = bankRequiredReserve(BigInt(owed.total), config.banks);
      capital = {
        bankId: own.id,
        accountId: vault.accountId,
        vault: BigInt(vault.balance),
        reserve,
        owed: BigInt(owed.total),
      };
    }
    const taken = drawInOrder(shortfall, [
      ...deposits.map((deposit) => deposit.available),
      capital
        ? bankWithdrawableCapital(
            capital.vault,
            capital.reserve > capital.owed ? capital.reserve : capital.owed,
          )
        : 0n,
    ]);
    for (const [index, { bankId, vault, deposit }] of deposits.entries()) {
      const amount = Number(taken[index] ?? 0n);
      if (amount === 0) continue;
      const entry = await post(
        trx,
        worldId,
        'bank.withdraw',
        bankId,
        vault.accountId,
        treasury.id,
        amount,
      );
      await trx
        .insertInto('game.bank_deposit_movements')
        .values({
          world_id: worldId,
          deposit_id: deposit.id,
          bank_id: bankId,
          house_id: houseId,
          kind: 'withdraw',
          amount,
          ledger_entry_id: entry,
        })
        .execute();
      events.push({
        type: 'BankWithdrawn',
        payload: {
          bankId,
          depositId: deposit.id,
          amount,
          balance: Number(deposit.balance) - amount,
          houseId,
        },
      });
      drawn.banks += BigInt(amount);
    }
    const fromCapital = Number(taken[deposits.length] ?? 0n);
    if (capital && fromCapital > 0) {
      await post(
        trx,
        worldId,
        'bank.capital_out',
        capital.bankId,
        capital.accountId,
        treasury.id,
        fromCapital,
      );
      events.push({
        type: 'BankCapitalMoved',
        payload: {
          bankId: capital.bankId,
          direction: 'out',
          amount: fromCapital,
          vault: Number(capital.vault) - fromCapital,
          requiredReserve: Number(capital.reserve),
          houseId,
        },
      });
      drawn.banks += BigInt(fromCapital);
    }
  }
  await record(trx, events);
  return drawn;
}
