import {
  CONFLICT_CONTRIBUTE_ERROR_CODES,
  conflictContributeInputSchema,
  conflictContributeOutputSchema,
} from '@oikos/contracts';
import { accountHouseId } from '@oikos/operations';
import { contributionValue } from '@oikos/sim';
import { sql } from 'kysely';
import { defineCommand, type CommandResult } from '../registry';
import { lock, systemAccount } from './loan-borrow';

const refuse = (code: string, message: string): CommandResult<never> => ({
  ok: false,
  error: { code, message },
});
const NO_STOCK = { code: 'INSUFFICIENT_STOCK', message: 'Not enough free stock.' };
const ENGAGED = { code: 'SHIP_ENGAGED', message: 'This galley is engaged in a conflict.' };
const ENDED = { code: 'CONFLICT_NOT_FOUND', message: 'Unknown or ended conflict.' };
const NOT_READY = { code: 'SHIP_NOT_READY', message: 'This galley is not docked and manned.' };
const TOO_LARGE = { code: 'CONTRIBUTION_TOO_LARGE', message: 'This contribution is too large.' };
const byId = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Une maison citoyenne contribue à un conflit en cours, dans le camp de sa cité (6.5, #742) : oboles au puits des
 * contributions (écriture `conflict.contribution`, nature 4.1 `other`), vivres de son stock libre vers
 * `conflict_supplies`, galères à quai engagées jusqu'à la fin. Valeur à la configuration en vigueur, celle vue faisant
 * foi. Verrous : la clôture du monde en partage (`close.ts`), l'agora, la trésorerie, les galères, les stocks.
 */
export const conflictContribute = defineCommand({
  name: 'conflict.contribute',
  input: conflictContributeInputSchema,
  output: conflictContributeOutputSchema,
  errors: CONFLICT_CONTRIBUTE_ERROR_CODES,
  // La base fait foi sous concurrence : ni découvert, ni stock réservé versé, ni galère engagée deux fois.
  errorByConstraint: {
    accounts_no_overdraft: { code: 'INSUFFICIENT_FUNDS', message: 'Not enough money.' },
    inventories_reserved_within_quantity: NO_STOCK,
    inventories_quantity_check: NO_STOCK,
    ships_engaged: ENGAGED,
    conflict_galleys_pkey: ENGAGED,
    conflict_galleys_docked: NOT_READY,
    conflict_contributions_in_progress: ENDED,
    conflict_contributions_camp_score: TOO_LARGE,
    conflict_contributions_worth: TOO_LARGE,
  },
  async handler({ trx, userId, emit, config }, input) {
    const house = await trx
      .selectFrom('game.houses as h')
      .innerJoin('game.citizenships as z', 'z.house_id', 'h.id')
      .select(['h.id', 'h.world_id', 'z.city_id', 'z.status'])
      .where('h.id', '=', accountHouseId(userId))
      .executeTakeFirst();
    if (!house) return refuse('HOUSE_NOT_FOUND', 'This account has no house.');
    const rules = config.conflicts;
    if (!rules) return refuse('CONTRIBUTIONS_CLOSED', 'No contribution is open.');
    await sql`select pg_advisory_xact_lock_shared(hashtextextended(${`close:${house.world_id}`}, 0))`.execute(
      trx,
    );
    await lock(trx, `market:${house.world_id}`);
    const conflict = await trx
      .selectFrom('game.conflicts')
      .select('id')
      .where('id', '=', input.conflictId)
      .where('world_id', '=', house.world_id)
      .where('ended_at', 'is', null)
      .executeTakeFirst();
    if (!conflict) return refuse(ENDED.code, ENDED.message);
    if (house.status !== 'citizen')
      return refuse('NOT_CITIZEN', 'Only a citizen house contributes to a conflict.');
    const camp = await trx
      .selectFrom('game.conflict_sides')
      .select('side')
      .where('conflict_id', '=', conflict.id)
      .where('city_id', '=', house.city_id)
      .executeTakeFirst();
    if (!camp)
      return refuse('NOT_IN_CONFLICT', 'The city of this house is in no camp of this conflict.');
    const supplies = [...input.supplies].sort((a, b) => byId(a.goodId, b.goodId));
    const prices = supplies.map(({ goodId, quantity }) => ({
      goodId,
      quantity,
      referencePriceOboles: rules.supplyGoodIds.includes(goodId)
        ? config.goods.find((good) => good.id === goodId)?.referencePriceOboles
        : undefined,
    }));
    if (prices.some((row) => row.referencePriceOboles === undefined))
      return refuse('GOOD_NOT_SUPPLY', 'This good is not accepted as supplies.');

    const treasury =
      input.oboles === 0
        ? null
        : await trx
            .selectFrom('game.accounts')
            .select(['id', 'balance'])
            .where('house_id', '=', house.id)
            .where('kind', '=', 'house')
            .forUpdate()
            .executeTakeFirstOrThrow();
    const shipIds = [...input.galleyShipIds].map((id) => id.toLowerCase()).sort(byId);
    const ships =
      shipIds.length === 0
        ? []
        : await trx
            .selectFrom('game.ships')
            .select(['id', 'class_id', 'docked_city_id', 'laid_up_at'])
            .where('id', 'in', shipIds)
            .where('house_id', '=', house.id)
            .orderBy('id')
            .forUpdate()
            .execute();
    // Le navire d'un autre joueur est indiscernable d'un navire inexistant.
    if (ships.length !== shipIds.length) return refuse('SHIP_NOT_FOUND', 'Unknown ship.');
    const galleys = ships.flatMap((ship) => {
      const shipClass = config.ships.classes.find((row) => row.id === ship.class_id);
      return shipClass?.capacityUnits === 0 ? [{ ...ship, shipClass }] : [];
    });
    if (galleys.length !== ships.length)
      return refuse('SHIP_NOT_GALLEY', 'Only a galley that carries no cargo is engaged.');
    if (galleys.some((ship) => ship.docked_city_id === null || ship.laid_up_at !== null))
      return refuse(NOT_READY.code, NOT_READY.message);
    // Une galère déjà engagée : la base la refuse (`ships_engaged`), sous le verrou de sa ligne.
    let value: ReturnType<typeof contributionValue>;
    try {
      value = contributionValue({
        oboles: input.oboles,
        supplies: prices.map((row) => ({
          ...row,
          referencePriceOboles: row.referencePriceOboles ?? 0,
        })),
        galleys: galleys.map((ship) => ship.shipClass),
      });
    } catch {
      return refuse(TOO_LARGE.code, TOO_LARGE.message);
    }
    if (value.valueOboles !== input.expectedValueOboles)
      return refuse('VALUE_CHANGED', `This contribution is now worth ${value.valueOboles} oboles.`);
    if (treasury && Number(treasury.balance) < input.oboles)
      return refuse('INSUFFICIENT_FUNDS', 'Not enough money.');
    const goodIds = supplies.map((row) => row.goodId);
    const stocks =
      supplies.length === 0
        ? []
        : await trx
            .selectFrom('game.inventories')
            .select(['id', 'good_id', 'quantity', 'reserved'])
            .where('house_id', '=', house.id)
            .where('city_id', '=', house.city_id)
            .where('good_id', 'in', goodIds)
            .orderBy(sql`good_id collate "C"`)
            .forUpdate()
            .execute();
    const stockOf = (goodId: string) => stocks.find((stock) => stock.good_id === goodId);
    for (const { goodId, quantity } of supplies) {
      const stock = stockOf(goodId);
      if (!stock || Number(stock.quantity) - Number(stock.reserved) < quantity)
        return refuse(NO_STOCK.code, NO_STOCK.message);
    }

    let entryId: string | null = null;
    if (treasury) {
      const sink = await systemAccount(trx, house.world_id, 'sink_conflict_contributions');
      const entry = await trx
        .insertInto('game.ledger_entries')
        .values({
          world_id: house.world_id,
          kind: 'conflict.contribution',
          meta: JSON.stringify({ houseId: house.id, conflictId: conflict.id }),
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      entryId = entry.id;
      await trx
        .insertInto('game.ledger_lines')
        .values([
          { entry_id: entry.id, account_id: treasury.id, amount: -input.oboles },
          { entry_id: entry.id, account_id: sink.id, amount: input.oboles },
        ])
        .execute();
    }
    const contribution = await trx
      .insertInto('game.conflict_contributions')
      .values({
        world_id: house.world_id,
        conflict_id: conflict.id,
        house_id: house.id,
        city_id: house.city_id,
        side: camp.side,
        oboles: value.oboles,
        supplies_oboles: value.suppliesOboles,
        galleys_oboles: value.galleysOboles,
        ledger_entry_id: entryId,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    if (supplies.length > 0)
      await trx
        .insertInto('game.stock_ledger')
        .values(
          supplies.map(({ goodId, quantity }) => ({
            world_id: house.world_id,
            good_id: goodId,
            quantity,
            from_inventory_id: stockOf(goodId)?.id ?? null,
            to_system: 'conflict_supplies',
            kind: 'conflict.contribution',
            conflict_contribution_id: contribution.id,
          })),
        )
        .execute();
    if (galleys.length > 0)
      await trx
        .insertInto('game.conflict_galleys')
        .values(
          galleys.map((ship) => ({
            conflict_id: conflict.id,
            ship_id: ship.id,
            world_id: house.world_id,
            house_id: house.id,
            contribution_id: contribution.id,
            class_id: ship.class_id,
            value_oboles: ship.shipClass.purchaseCostOboles,
          })),
        )
        .execute();

    const data = {
      contributionId: contribution.id,
      conflictId: conflict.id,
      side: camp.side,
      oboles: value.oboles,
      supplies,
      galleyShipIds: shipIds,
      valueOboles: value.valueOboles,
    };
    emit({
      type: 'ConflictContributed',
      payload: { ...data, houseId: house.id, cityId: house.city_id },
    });
    return { ok: true, data };
  },
});
