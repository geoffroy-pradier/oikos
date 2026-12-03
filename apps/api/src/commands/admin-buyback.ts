import { OLYMPE_RULES, validateConfig } from '@oikos/config';
import {
  ADMIN_BUY_BACK_GOOD_ERROR_CODES,
  adminBuyBackGoodInputSchema,
  adminBuyBackGoodOutputSchema,
  BUYBACK_ROLES,
} from '@oikos/contracts';
import { planBuyback, sameBuybackTotals, type SystemAccountKey } from '@oikos/sim';
import { sql } from 'kysely';
import { defineCommand } from '../registry';

/** Robinet du rachat (5.5) et extrémité du journal des stocks dont rien ne ressort (migration 43). */
const FAUCET: SystemAccountKey = 'faucet_good_buyback';
const RETIRED = 'good_buyback';
const KIND = 'admin.good_buyback';

/**
 * Rachète tout le stock d'un bien que la configuration en vigueur connaît encore, pour qu'une version qui
 * le retire puisse être programmée (docs/specs/05-economie.md, 5.1 ; #229). En une transaction, tous mondes
 * confondus : les ordres ouverts du bien sont annulés comme par `market.cancelOrder` (séquestre rendu,
 * réservation levée), puis chaque maison est payée de son stock au prix de référence, depuis le robinet
 * de son monde, et ce stock passe à l'extrémité système `good_buyback`. Rien n'est fait si l'état n'est
 * plus celui qu'Olympe a montré (`BUYBACK_CHANGED`), ni tant que du stock du bien est gagé par un prêt de banque non
 * remboursé (`GOOD_PLEDGED`, #728), ni tant que du bien est en mer (`GOOD_AT_SEA`, #1093), ni si la version
 * désignée ne retire pas le bien ou n'est pas à venir (`GOOD_NOT_RETIRED`, #1110), ni si elle n'a pas été revue
 * par un second compte (`BUYBACK_REVIEW_REQUIRED`, #1455).
 */
export const adminBuyBackGood = defineCommand({
  name: 'admin.buyBackGood',
  admin: BUYBACK_ROLES,
  input: adminBuyBackGoodInputSchema,
  output: adminBuyBackGoodOutputSchema,
  errors: ADMIN_BUY_BACK_GOOD_ERROR_CODES,
  async handler({ trx, userId, emit, configAt, now, settings }, { goodId, versionId, expected }) {
    // Chaque instruction est bornée, comme la programmation et l'annulation (#1110) : un rachat qui attend
    // une ligne au-delà est abandonné, sans rien écrire, et rend les verrous d'agora qu'il tient.
    await sql`set local statement_timeout = '10s'`.execute(trx);
    // Prix de la version en vigueur à l'instant de la transaction, lue dans celle-ci, comme la programmation
    // (#234, #1110) : une clôture passée depuis le chargement de `config` a pu changer le prix ou le bien.
    const good = (await configAt(now)).goods.find((candidate) => candidate.id === goodId);
    if (!good) return { ok: false, error: { code: 'GOOD_NOT_FOUND', message: 'Unknown good.' } };
    const unitPrice = good.referencePriceOboles;
    // Le bien est retiré par la version désignée, et elle est à venir (#1110) : programmée pour une clôture
    // future, ou publiée après la version en vigueur depuis `buybackVersionDays` jours au plus (#1455) : une version
    // jamais programmée ne rouvre pas le rachat indéfiniment. Une programmation compte si elle l'emporte pour sa
    // clôture : ni annulée, ni suivie d'une autre non annulée pour la même échéance (comme l'écran, 15.4). Un bien
    // courant ne se rachète pas sans version qui le retire.
    // `own` : la version est de ce compte et aucun autre ne l'a programmée, comme la revue de la programmation (15.2) ;
    // comparé par la base, en `uuid`. `latest` : aucune version publiée après elle.
    const upcoming = await sql<{ payload: unknown; own: boolean; latest: boolean }>`
      select v.payload,
        coalesce(v.created_by = ${userId}::uuid, false)
          and not exists (select 1 from config.activations r
                          where r.version_id = v.id and r.created_by <> ${userId}::uuid) as own,
        not exists (select 1 from config.versions x where x.number > v.number) as latest
      from config.versions v
      where v.id = ${versionId}::uuid
        and ((v.number > coalesce((select w.number from config.versions w
                                   where w.id = config.active_version_at(${now})), 0)
              and v.created_at >= ${now}::timestamptz
                                  - make_interval(days => ${OLYMPE_RULES.buybackVersionDays}::int))
             or exists (select 1 from config.activations a
                        where a.version_id = v.id and a.activate_at > ${now}
                          and not exists (select 1 from config.activation_cancellations c
                                          where c.activation_id = a.id)
                          and not exists (select 1 from config.activations b
                                          where b.activate_at = a.activate_at and b.seq > a.seq
                                            and not exists (select 1 from config.activation_cancellations d
                                                            where d.activation_id = b.id))))`.execute(
      trx,
    );
    // Contenu validé comme à la programmation : une version hors schéma ne retire rien, elle n'entrera jamais en vigueur.
    const [row] = upcoming.rows;
    const retiring = row && validateConfig(row.payload);
    if (!retiring?.ok || retiring.config.goods.some((known) => known.id === goodId)) {
      const message =
        'No scheduled version, nor any recently published after the one in force, retires it.';
      return { ok: false, error: { code: 'GOOD_NOT_RETIRED', message } };
    }
    // Double validation (#1455) : un super-administrateur seul ne publie pas la version qui retire un bien courant pour
    // le racheter aussitôt. Un autre compte l'a publiée ou programmée. Dans un monde de test tenu par une seule
    // personne (`allowSelfReview`, 15.2), la sienne ne compte que si c'est la dernière publiée.
    if (row?.own && !(settings.allowSelfReview && row.latest)) {
      const message =
        'The version retiring the good is yours: another account publishes or schedules it.';
      return { ok: false, error: { code: 'BUYBACK_REVIEW_REQUIRED', message } };
    }

    // Verrou d'agora de chaque monde concerné, dans l'ordre des identifiants, avant toute ligne : comme un
    // ordre, la demande des PNJ ou l'entretien, qui le prennent d'abord. Un monde apparu entre la lecture
    // et les verrous est verrouillé ensuite.
    const locked = new Set<string>();
    const lockWorlds = async (worldIds: Iterable<string>) => {
      for (const worldId of [...new Set(worldIds)].filter((id) => !locked.has(id)).sort()) {
        await sql`select pg_advisory_xact_lock(hashtextextended(${`market:${worldId}`}, 0))`.execute(
          trx,
        );
        locked.add(worldId);
      }
    };
    // Les mondes où du bien est en mer aussi : le départ et l'arrivée d'un voyage prennent ce verrou.
    const concerned = await sql<{ world_id: string }>`
      select world_id from game.inventories where good_id = ${goodId} and quantity > 0
      union select world_id from game.orders where good_id = ${goodId} and status = 'open'
      union select world_id from game.voyage_cargo c where good_id = ${goodId}
        and exists (select 1 from game.voyages v where v.id = c.voyage_id and v.arrived_at is null)`.execute(
      trx,
    );
    await lockWorlds(concerned.rows.map((row) => row.world_id));
    // Ordre des verrous : ordres, puis stocks, puis toutes les trésoreries en une fois, dans l'ordre des maisons, avant
    // tout séquestre ou robinet, verrouillés à l'écriture de leurs lignes.
    // Un ordre placé, une annulation (`market.cancelOrder`, depuis #1029), la demande des PNJ et l'entretien prennent
    // d'abord le verrou d'agora de leur monde, que le rachat tient : ils l'attendent, quel que soit l'ordre dans
    // lequel ils verrouillent ensuite stocks, ordres et comptes.
    const orders = await trx
      .selectFrom('game.orders')
      .select(['id', 'world_id', 'house_id', 'city_id', 'side', 'price', 'remaining'])
      .where('good_id', '=', goodId)
      .where('status', '=', 'open')
      .orderBy('id')
      .forUpdate()
      .execute();
    const stocks = await trx
      .selectFrom('game.inventories')
      .select(['id', 'world_id', 'house_id', 'quantity'])
      .where('good_id', '=', goodId)
      .where('quantity', '>', '0')
      .orderBy('id')
      .forUpdate()
      .execute();
    // Cas rare : le premier stock ou le premier ordre ouvert du bien dans un monde a été validé entre la
    // lecture des mondes et les verrous ci-dessus. Le verrou d'agora de ce monde est alors pris après ses
    // lignes, hors de l'ordre habituel : un ordre ou une étape du moteur qui le tient déjà et attend l'une
    // de ces lignes ferait un interblocage, que Postgres rompt en annulant l'une des deux transactions.
    // Si c'est le rachat, il échoue sans rien écrire (`failed`, clé encore utilisable) et se relance. Les
    // lignes lues étant déjà verrouillées, ce qui est racheté reste cohérent dans tous les cas.
    await lockWorlds([...orders, ...stocks].map((row) => row.world_id));
    // Un stock gagé par un prêt de banque non remboursé (#728) ne sort par aucun chemin, rachat compris : refus
    // avant toute écriture. Lu sous les verrous des stocks, qu'un gage concurrent attend pour réserver le sien.
    const pledged = await trx
      .selectFrom('game.loans')
      .innerJoin('game.bank_loan_offers', 'game.bank_loan_offers.id', 'game.loans.offer_id')
      .select('game.loans.id')
      .where('game.bank_loan_offers.collateral_good_id', '=', goodId)
      .where('game.loans.status', '<>', 'repaid')
      .executeTakeFirst();
    if (pledged) {
      const message =
        'Some of this good secures bank loans: it is bought back once they are repaid.';
      return { ok: false, error: { code: 'GOOD_PLEDGED', message } };
    }
    // Une cargaison en mer est sortie du stock au départ et y revient à l'arrivée (#1093) : si le bien était
    // racheté sans elle, elle rendrait à l'arrivée un stock qu'aucune version ne pourrait plus retirer. Refus avant toute
    // écriture, lu sous le verrou d'agora des mondes où elle était, que le départ et l'arrivée prennent.
    const atSea = await trx
      .selectFrom('game.voyage_cargo')
      .innerJoin('game.voyages', 'game.voyages.id', 'game.voyage_cargo.voyage_id')
      .select('game.voyage_cargo.voyage_id')
      .where('game.voyage_cargo.good_id', '=', goodId)
      .where('game.voyages.arrived_at', 'is', null)
      .executeTakeFirst();
    if (atSea) {
      const message =
        'Some of this good is at sea: it is bought back once its voyages have arrived.';
      return { ok: false, error: { code: 'GOOD_AT_SEA', message } };
    }

    const plan = planBuyback(
      unitPrice,
      stocks.map((stock) => ({
        inventoryId: stock.id,
        houseId: stock.house_id,
        worldId: stock.world_id,
        quantity: Number(stock.quantity),
      })),
      orders.map((order) => ({
        orderId: order.id,
        houseId: order.house_id,
        worldId: order.world_id,
        cityId: order.city_id,
        side: order.side,
        price: Number(order.price),
        remaining: Number(order.remaining),
      })),
    );
    if (!sameBuybackTotals(plan.totals, expected)) {
      const { houses, units, cancelledOrders, oboles } = plan.totals;
      const message = `The holdings changed: ${houses} houses, ${units} units, ${cancelledOrders} open orders, ${oboles} oboles.`;
      return { ok: false, error: { code: 'BUYBACK_CHANGED', message } };
    }

    // 1. Ordres annulés : la base lève la réservation d'une vente (déclencheur des ordres).
    const ids = orders.map((order) => order.id);
    if (ids.length > 0) {
      await trx
        .updateTable('game.orders')
        .set({ status: 'cancelled' })
        .where('id', 'in', ids)
        .execute();
    }
    // 2. Écritures en un nombre d'instructions qui ne dépend pas du nombre de maisons (#1110) : le rachat tient le
    // verrou d'agora de tous les mondes concernés jusqu'à sa validation. Trésoreries verrouillées en une fois,
    // dans l'ordre des maisons, avant toute ligne ; le séquestre ensuite, par sa ligne : comme `market.cancelOrder`.
    const houseIds = plan.houses.map((house) => house.houseId);
    const treasuries = await trx
      .selectFrom('game.accounts')
      .select(['id', 'house_id'])
      .where('house_id', '=', sql<string>`any(${houseIds}::uuid[])`)
      .where('kind', '=', 'house')
      .orderBy('house_id')
      .forUpdate()
      .execute();
    const system = await trx
      .selectFrom('game.accounts')
      .select(['id', 'house_id', 'world_id'])
      .where(({ eb, or, and }) =>
        or([
          and([
            eb('house_id', '=', sql<string>`any(${houseIds}::uuid[])`),
            eb('kind', '=', 'escrow'),
          ]),
          and([
            eb('kind', '=', 'system'),
            eb('system_key', '=', FAUCET),
            eb('world_id', '=', sql<string>`any(${[...locked]}::uuid[])`),
          ]),
        ]),
      )
      .execute();
    const treasuryOf = new Map(treasuries.map((account) => [account.house_id, account.id]));
    const escrowOf = new Map(system.map((account) => [account.house_id ?? '', account.id]));
    const faucetOf = new Map(
      system.filter((account) => !account.house_id).map((a) => [a.world_id, a.id]),
    );
    // Séquestre de ses achats annulés, rendu en une écriture, comme `market.cancelOrder` ; puis le rachat : le
    // robinet de son monde paie la maison, son stock quitte la circulation.
    const postings = plan.houses.flatMap((house) => {
      const { houseId, worldId, units } = house;
      const faucet = faucetOf.get(worldId);
      if (house.units > 0 && !faucet) throw new Error(`World ${worldId} has no ${FAUCET} account`);
      return [
        ...(house.escrowReleasedOboles > 0
          ? [
              {
                house,
                kind: 'market.escrow_release',
                from: escrowOf.get(houseId),
                amount: house.escrowReleasedOboles,
                meta: { houseId },
              },
            ]
          : []),
        ...(units > 0
          ? [
              {
                house,
                kind: KIND,
                from: faucet,
                amount: house.oboles,
                meta: { houseId, goodId, units, unitPriceOboles: unitPrice, boughtBackBy: userId },
              },
            ]
          : []),
      ];
    });
    if (postings.length > 0) {
      const entries = await sql<{ id: string; kind: string; house_id: string }>`
        insert into game.ledger_entries (world_id, kind, meta)
        select * from unnest(${postings.map((p) => p.house.worldId)}::uuid[],
                             ${postings.map((p) => p.kind)}::text[],
                             ${postings.map((p) => JSON.stringify(p.meta))}::jsonb[])
        returning id, kind, meta->>'houseId' as house_id`.execute(trx);
      const entryOf = new Map(
        entries.rows.map((entry) => [`${entry.kind}:${entry.house_id}`, entry.id]),
      );
      const entryId = (kind: string, houseId: string) => {
        const id = entryOf.get(`${kind}:${houseId}`);
        if (!id) throw new Error(`No ${kind} entry for house ${houseId}`);
        return id;
      };
      const lines = postings.flatMap((p) => {
        const id = entryId(p.kind, p.house.houseId);
        const treasury = treasuryOf.get(p.house.houseId);
        if (!p.from || !treasury) throw new Error(`House ${p.house.houseId} has no account`);
        return [
          { id, account: p.from, amount: -p.amount },
          { id, account: treasury, amount: p.amount },
        ];
      });
      await sql`
        insert into game.ledger_lines (entry_id, account_id, amount)
        select * from unnest(${lines.map((l) => l.id)}::uuid[], ${lines.map((l) => l.account)}::uuid[],
                             ${lines.map((l) => l.amount)}::bigint[])`.execute(trx);
      const stocked = plan.houses.flatMap((house) =>
        house.stocks.map((stock) => ({ stock, entry: entryId(KIND, house.houseId) })),
      );
      if (stocked.length > 0)
        await sql`
          insert into game.stock_ledger
            (world_id, good_id, quantity, from_inventory_id, to_system, kind, ledger_entry_id)
          select w, ${goodId}, q, i, ${RETIRED}, ${KIND}, e
          from unnest(${stocked.map((s) => s.stock.worldId)}::uuid[], ${stocked.map((s) => s.stock.quantity)}::bigint[],
                      ${stocked.map((s) => s.stock.inventoryId)}::uuid[], ${stocked.map((s) => s.entry)}::uuid[])
            as u (w, q, i, e)`.execute(trx);
    }
    // 3. Un événement par maison concernée ; chaque ordre annulé l'est aussi, comme par son joueur.
    for (const house of plan.houses) {
      for (const { orderId, cityId, side, remaining } of house.orders) {
        const payload = {
          orderId,
          houseId: house.houseId,
          cityId,
          goodId,
          side,
          released: remaining,
        };
        emit({ type: 'OrderCancelled', payload });
      }
      const { houseId, worldId, units, oboles, cancelledOrders } = house;
      const payload = { houseId, worldId, goodId, units, oboles, cancelledOrders };
      emit({
        type: 'GoodBoughtBack',
        payload: { ...payload, unitPriceOboles: unitPrice, boughtBackBy: userId },
      });
    }
    // Le résultat nomme chaque maison : le journal d'audit le rend tel quel.
    const houses = plan.houses.map(({ stocks: _stocks, orders: _orders, ...house }) => house);
    const data = { goodId, unitPriceOboles: unitPrice, totals: plan.totals, houses };
    return { ok: true, data };
  },
});
