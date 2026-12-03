import {
  portDuesBaseOboles,
  routeLossRiskBps,
  routeProvisionsOboles,
  routeStormLossRiskBps,
  shipLossRiskReductionBps,
  shipRoute,
} from '@oikos/config';
import {
  VOYAGE_DEPART_ERROR_CODES,
  voyageDepartInputSchema,
  voyageDepartOutputSchema,
} from '@oikos/contracts';
import { houseCityRatesOf } from '@oikos/db';
import {
  cargoUnits,
  convoyDurationSeconds,
  convoyLossRiskReductionBps,
  departureCost,
  fairWindSeconds,
  graceToConsume,
  stormDurationSeconds,
  voyageLossRiskBps,
} from '@oikos/sim';
import { sql } from 'kysely';
import { defineCommand, type CommandResult } from '../registry';
import { accountHouseId } from '@oikos/operations';
import { checkBottomry, disburseBottomry } from './bottomry';
import { lock, lockHouse } from './loan-borrow';

const refuse = (code: string, message: string): CommandResult<never> => ({
  ok: false,
  error: { code, message },
});
const NO_STOCK = { code: 'INSUFFICIENT_STOCK', message: 'Not enough free stock to load.' };
const ENGAGED = {
  code: 'SHIP_ENGAGED',
  message: 'This galley is engaged in a conflict in progress: it stays docked until it ends.',
};

/**
 * Un navire part d'une cité vers une autre (4.6) : sa cargaison sort du stock libre de la maison vers
 * l'extrémité `in_transit`, rattachée au voyage ; la maison paie les provisions (puits) et le droit de port
 * de la cité d'arrivée (5.6 : coefficient de cette cité, remise entre membres d'une ligue, part détruite, reste au
 * trésor de la cité) dans une écriture
 * `voyage.departure`. L'arrivée est jouée par le moteur (#253). Un autre coût que le coût vu est refusé.
 * Un départ pendant une tempête de sa route (7.4, #267) allonge le trajet de l'ampleur de la plus forte (à égalité,
 * le plus petit identifiant, soit la planification la plus ancienne) ; le retard est
 * expliqué dans `event_effects`. Les événements sont lus sans verrou : ils ne changent jamais, et commencent
 * après leur planification.
 * La même tempête majore le risque de perte de la route (#730) : le risque est fixé ici, gardé avec le voyage,
 * et tiré à l'arrivée par le moteur ; une tempête qui commence en mer ne le change pas.
 * Un vent favorable en attente de la maison (7.1, #266), le plus ancien, raccourcit ensuite le trajet
 * (`fairWindSeconds`, sur la durée que la tempête a fixée) et se consomme ; s'il ne retire pas une seconde, il reste
 * en attente. Les grâces en attente sont verrouillées en dernier, après les stocks, comme par une récolte.
 * Conflits (6.5, #741) : un blocus en cours entre les deux cités refuse le départ (`ROUTE_BLOCKADED`) ; une guerre de
 * course allonge le trajet comme une tempête de son ampleur, après elle, sans majorer le risque ; un embargo du port
 * d'arrivée contre la cité de la maison majore son droit de port (`game.city_rates`).
 * Un navire engagé dans un conflit en cours (#742), en tête ou en escorte, ne part pas (`SHIP_ENGAGED`).
 * Escorte (#740) : des galères de la maison (classes sans cargaison), à quai et armées dans la cité de départ, partent
 * avec le navire. Chacune a son voyage, sans cargaison ni risque, qui désigne celui qu'elle escorte ; le convoi va à la
 * vitesse du plus lent, et la meilleure réduction de ses navires réduit le risque du navire escorté. L'écriture
 * `voyage.departure` du voyage escorté paie les provisions et le droit de port de chaque navire, arrondis pour sa
 * classe ; le coût vu est celui de tout le convoi.
 * Prêt maritime (5.4, #731) : le départ accepte une offre de banque garantie par ce voyage (ce navire, cette route), aux
 * conditions vues ; le principal est versé du coffre à la trésorerie dans la même transaction, et compte pour payer le
 * départ. La maison et sa Timè sont verrouillées avant l'agora, comme par `loan.acceptOffer`.
 */
export const voyageDepart = defineCommand({
  name: 'voyage.depart',
  input: voyageDepartInputSchema,
  output: voyageDepartOutputSchema,
  errors: VOYAGE_DEPART_ERROR_CODES,
  // La base fait foi sous concurrence : ni découvert, ni stock réservé emporté, ni second voyage en mer.
  errorByConstraint: {
    accounts_no_overdraft: { code: 'INSUFFICIENT_FUNDS', message: 'Not enough money.' },
    inventories_reserved_within_quantity: NO_STOCK,
    inventories_quantity_check: NO_STOCK,
    voyages_one_at_sea_idx: { code: 'SHIP_AT_SEA', message: 'This ship is at sea.' },
    ships_engaged: ENGAGED,
    loans_offer_open: { code: 'LOAN_OFFER_CLOSED', message: 'This offer is no longer open.' },
    loans_offer_once: { code: 'LOAN_OFFER_CLOSED', message: 'This offer is no longer open.' },
    loans_collateral_free: {
      code: 'LOAN_NOT_FOR_VOYAGE',
      message: 'This offer does not secure this voyage.',
    },
  },
  async handler({ trx, userId, emit, configAt, now }, input) {
    // Une seule version, celle en vigueur à l'instant de la transaction, que le journal garde (#1467) : droits de port
    // et prêt maritime ne se tarifent pas sous deux versions à la frontière d'une clôture.
    const config = await configAt(now);
    const owned = await trx
      .selectFrom('game.ships')
      .select(['id', 'world_id', 'house_id', 'class_id'])
      .where('id', '=', input.shipId)
      .where('house_id', '=', accountHouseId(userId))
      .executeTakeFirst();
    // Le navire d'un autre joueur est indiscernable d'un navire inexistant.
    if (!owned) return refuse('SHIP_NOT_FOUND', 'Unknown ship.');
    const cities = await trx
      .selectFrom('game.cities')
      .select(['id', 'slug'])
      .where('world_id', '=', owned.world_id)
      .where('id', 'in', [input.fromCityId, input.toCityId])
      .execute();
    const slugOf = (cityId: string) => cities.find((city) => city.id === cityId)?.slug;
    const toSlug = slugOf(input.toCityId);
    if (toSlug === undefined) return refuse('CITY_NOT_FOUND', 'Unknown city.');
    if (input.cargo.some((line) => !config.goods.some((good) => good.id === line.goodId)))
      return refuse('GOOD_NOT_FOUND', 'Unknown good.');
    if (input.bottomryLoan) {
      await lockHouse(trx, userId);
      await lock(trx, `honor:${owned.house_id}`);
    }

    // Ordre des verrous : l'agora du monde (ses échanges touchent stocks et trésoreries de plusieurs
    // maisons), la trésorerie, le navire, ses galères d'escorte par identifiant, puis les stocks dans l'ordre des
    // biens. La clôture prend le même
    // verrou d'agora d'abord : un départ ne s'intercale pas dans son prélèvement. `ship.acquire` et
    // `site.restart` ne verrouillent rien après la trésorerie que ce départ tienne avant elle.
    await sql`select pg_advisory_xact_lock(hashtextextended(${`market:${owned.world_id}`}, 0))`.execute(
      trx,
    );
    const account = await trx
      .selectFrom('game.accounts')
      .select(['id', 'balance'])
      .where('house_id', '=', owned.house_id)
      .where('kind', '=', 'house')
      .forUpdate()
      .executeTakeFirstOrThrow();
    const ship = await trx
      .selectFrom('game.ships')
      .select(['docked_city_id', 'laid_up_at'])
      .where('id', '=', owned.id)
      .forUpdate()
      .executeTakeFirstOrThrow();
    if (ship.docked_city_id === null) return refuse('SHIP_AT_SEA', 'This ship is at sea.');
    if (ship.docked_city_id !== input.fromCityId)
      return refuse('SHIP_NOT_IN_CITY', 'This ship is docked in another city.');
    if (ship.laid_up_at !== null)
      return refuse('SHIP_LAID_UP', 'This ship is laid up until its upkeep is paid.');

    const shipClass = config.ships.classes.find((candidate) => candidate.id === owned.class_id);
    if (!shipClass) return refuse('SHIP_CLASS_RETIRED', 'This ship class is no longer in service.');
    const escortIds = input.escortShipIds ?? [];
    // Deux départs du même monde sont déjà rangés l'un après l'autre par le verrou d'agora (#1152) : celui des
    // galères ne vaut que contre un écrivain qui ne le prendrait pas, et l'index `voyages_one_at_sea_idx` en dernier.
    const escorts =
      escortIds.length === 0
        ? []
        : await trx
            .selectFrom('game.ships')
            .select(['id', 'class_id', 'docked_city_id', 'laid_up_at'])
            .where('id', 'in', escortIds)
            .where('house_id', '=', owned.house_id)
            .orderBy('id')
            .forUpdate()
            .execute();
    // La galère d'un autre joueur est indiscernable d'une galère inexistante.
    if (escorts.length !== escortIds.length)
      return refuse('ESCORT_NOT_FOUND', 'Unknown escort galley.');
    if (escorts.some((row) => row.docked_city_id !== input.fromCityId || row.laid_up_at !== null))
      return refuse('ESCORT_NOT_READY', 'An escort galley is not docked and manned here.');
    // Galères dans l'ordre de la commande, chacune d'une classe en vigueur qui ne porte aucune cargaison.
    const galleys = escortIds.flatMap((id) => {
      const classId = escorts.find((row) => row.id === id)?.class_id;
      const galley = config.ships.classes.find((candidate) => candidate.id === classId);
      return galley?.capacityUnits === 0 ? [{ id, shipClass: galley }] : [];
    });
    if (galleys.length !== escortIds.length)
      return refuse('ESCORT_NOT_GALLEY', 'Only a galley that carries no cargo escorts a ship.');
    const convoy = [{ id: owned.id, shipClass }, ...galleys];
    // Une galère engagée dans un conflit en cours (6.5, #742) reste à quai jusqu'à sa fin, en tête comme en escorte :
    // lu sous les verrous des navires, que prend aussi l'engagement.
    const engaged = await trx
      .selectFrom('game.conflict_galleys as g')
      .innerJoin('game.conflicts as c', 'c.id', 'g.conflict_id')
      .select('g.ship_id')
      .where(
        'g.ship_id',
        'in',
        convoy.map((member) => member.id),
      )
      .where('c.ended_at', 'is', null)
      .executeTakeFirst();
    if (engaged) return refuse(ENGAGED.code, ENGAGED.message);
    const fromSlug = slugOf(input.fromCityId) ?? '';
    const route = shipRoute(config, fromSlug, toSlug);
    if (!route) return refuse('NO_ROUTE', 'No sea route links these cities.');
    if (cargoUnits(input.cargo) > shipClass.capacityUnits)
      return refuse('CARGO_OVER_CAPACITY', `This ship carries ${shipClass.capacityUnits} units.`);
    // Conflit en cours entre les deux cités (6.5, #741), lu sous le verrou de l'agora, que prend aussi la clôture qui
    // déclare et finit les conflits : un blocus refuse le départ, sans rien payer ni charger.
    const conflict = await sql<{ conflict_id: string; kind: string; effect_bps: number }>`
      select conflict_id, kind, effect_bps from game.opposing_conflict(${input.fromCityId}, ${input.toCityId})`
      .execute(trx)
      .then(({ rows }) => rows[0]);
    if (conflict?.kind === 'blockade')
      return refuse('ROUTE_BLOCKADED', 'A blockade closes the route between these cities.');
    // Coefficient de la cité d'arrivée (5.6) : dernier décret appliqué, sinon la configuration, et remise d'un port de la
    // ligue de la cité de la maison (6.5, #738), majoré d'un embargo de ce port contre la cité de la maison (#741), lus
    // sous le verrou de l'agora, que prend aussi la clôture qui applique un décret ou règle les ligues et les conflits.
    const arrival = await houseCityRatesOf(
      trx,
      owned.world_id,
      input.toCityId,
      owned.house_id,
      config,
    );
    // Le coût du convoi : celui de chaque navire, aux tarifs de sa classe, arrondi pour lui seul.
    const costs = convoy.map((member) =>
      departureCost({
        provisionsOboles: routeProvisionsOboles(route, member.shipClass.id),
        portDuesBaseOboles: portDuesBaseOboles(config, member.shipClass.id),
        cityCoefficientBps: arrival.portDuesCoefficientBps,
        burnShareBps: config.ships.portDues.burnShareBps,
        portDuesDiscountBps: arrival.portDuesDiscountBps,
      }),
    );
    const sum = (part: (one: (typeof costs)[number]) => number) =>
      costs.reduce((total, one) => total + part(one), 0);
    const cost = {
      provisionsOboles: sum((one) => one.provisionsOboles),
      portDues: {
        oboles: sum((one) => one.portDues.oboles),
        burned: sum((one) => one.portDues.burned),
        treasury: sum((one) => one.portDues.treasury),
      },
      totalOboles: sum((one) => one.totalOboles),
    };
    // Le coût affiché fait foi : un autre tarif (configuration activée entre-temps) n'est pas prélevé.
    if (input.expectedCostOboles !== cost.totalOboles)
      return refuse('PRICE_CHANGED', `This voyage now costs ${cost.totalOboles} oboles.`);

    // Stocks de la cargaison, verrouillés dans l'ordre des biens (classement "C"), comme une récolte : le
    // stock libre exclut ce que réservent les ventes en attente.
    const goods = input.cargo.map((line) => line.goodId).sort();
    const stocks =
      goods.length === 0
        ? []
        : await trx
            .selectFrom('game.inventories')
            .select(['id', 'good_id', 'quantity', 'reserved'])
            .where('house_id', '=', owned.house_id)
            .where('city_id', '=', input.fromCityId)
            .where('good_id', 'in', goods)
            .orderBy(sql`good_id collate "C"`)
            .forUpdate()
            .execute();
    const stockOf = (goodId: string) => stocks.find((stock) => stock.good_id === goodId);
    for (const line of input.cargo) {
      const stock = stockOf(line.goodId);
      if (!stock || Number(stock.quantity) - Number(stock.reserved) < line.quantity)
        return refuse(NO_STOCK.code, NO_STOCK.message);
    }
    // Prêt maritime : l'offre et le coffre, sous l'agora, aux règles et à l'horloge de la version en vigueur à `now`.
    const terms = input.bottomryLoan;
    const lending =
      terms &&
      (await checkBottomry(
        trx,
        config,
        now,
        {
          houseId: owned.house_id,
          shipId: owned.id,
          fromCityId: input.fromCityId,
          toCityId: input.toCityId,
        },
        terms,
      ));
    if (lending && 'ok' in lending) return lending;
    if (Number(account.balance) + (terms?.principal ?? 0) < cost.totalOboles)
      return refuse('INSUFFICIENT_FUNDS', 'Not enough money.');

    // L'arrivée prévue est comptée sur l'horloge de la base, celle du départ (`now()`).
    const storm = await trx
      .selectFrom('game.world_events')
      .select(['id', 'magnitude_bps'])
      .where('model', '=', 'storm')
      .where((eb) =>
        eb.or([
          eb.and([eb('city_id', '=', input.fromCityId), eb('other_city_id', '=', input.toCityId)]),
          eb.and([eb('city_id', '=', input.toCityId), eb('other_city_id', '=', input.fromCityId)]),
        ]),
      )
      .where('starts_at', '<=', sql<Date>`now()`)
      .where('ends_at', '>', sql<Date>`now()`)
      .orderBy('magnitude_bps', 'desc')
      .orderBy('id')
      .limit(1)
      .executeTakeFirst();
    const calm = convoyDurationSeconds(
      route.hours,
      convoy.map((member) => member.shipClass.speedBps),
    );
    const stormy = storm ? stormDurationSeconds(calm, storm.magnitude_bps) : calm;
    // Guerre de course (#741) : le trajet s'allonge comme par une tempête de son ampleur, sans majorer le risque.
    const raided =
      conflict?.kind === 'privateering'
        ? stormDurationSeconds(stormy, conflict.effect_bps)
        : stormy;
    const pending = await trx
      .selectFrom('game.graces_used')
      .select(['id', 'grace_id', 'magnitude_bps', 'invoked_at'])
      .where('house_id', '=', owned.house_id)
      .where('effect', '=', 'fair_wind')
      .where('consumed_at', 'is', null)
      .orderBy('invoked_at')
      .orderBy('id')
      .forUpdate()
      .execute();
    const wind = graceToConsume(
      pending.map((row) => ({ ...row, effect: 'fair_wind', invokedAt: row.invoked_at })),
      'fair_wind',
      (candidate) => fairWindSeconds(raided, candidate.magnitude_bps) < raided,
    );
    const seconds = wind ? fairWindSeconds(raided, wind.magnitude_bps) : raided;
    const lossRiskBps = voyageLossRiskBps({
      routeRiskBps: routeLossRiskBps(route),
      stormRiskBps: routeStormLossRiskBps(route),
      storm: storm !== undefined,
      escortReductionBps: convoyLossRiskReductionBps(
        convoy.map((member) => shipLossRiskReductionBps(member.shipClass)),
      ),
    });
    const voyage = await trx
      .insertInto('game.voyages')
      .values({
        world_id: owned.world_id,
        house_id: owned.house_id,
        ship_id: owned.id,
        from_city_id: input.fromCityId,
        to_city_id: input.toCityId,
        arrives_at: sql<Date>`now() + ${seconds} * interval '1 second'`,
        loss_risk_bps: lossRiskBps,
      })
      .returning(['id', 'departed_at', 'arrives_at'])
      .executeTakeFirstOrThrow();
    // Le principal, avant que l'écriture du départ ne débite la trésorerie.
    const bottomryLoan =
      terms && lending
        ? await disburseBottomry(
            trx,
            config,
            {
              worldId: owned.world_id,
              houseId: owned.house_id,
              treasuryId: account.id,
              voyageId: voyage.id,
            },
            terms,
            lending,
          )
        : undefined;
    // Les escortes, après le voyage qu'elles escortent, à la même arrivée prévue (même expression, même `now()`).
    const escortVoyages =
      galleys.length === 0
        ? []
        : await trx
            .insertInto('game.voyages')
            .values(
              galleys.map((galley) => ({
                world_id: owned.world_id,
                house_id: owned.house_id,
                ship_id: galley.id,
                from_city_id: input.fromCityId,
                to_city_id: input.toCityId,
                arrives_at: sql<Date>`now() + ${seconds} * interval '1 second'`,
                escorted_voyage_id: voyage.id,
              })),
            )
            .returning(['id as voyageId', 'ship_id as shipId'])
            .execute();
    const convoyVoyageIds = [voyage.id, ...escortVoyages.map((escort) => escort.voyageId)];
    if (input.cargo.length > 0) {
      await trx
        .insertInto('game.voyage_cargo')
        .values(
          input.cargo.map((line) => ({
            voyage_id: voyage.id,
            world_id: owned.world_id,
            good_id: line.goodId,
            quantity: line.quantity,
          })),
        )
        .execute();
      await trx
        .insertInto('game.stock_ledger')
        .values(
          input.cargo.map((line) => ({
            world_id: owned.world_id,
            good_id: line.goodId,
            quantity: line.quantity,
            from_inventory_id: stockOf(line.goodId)?.id ?? null,
            to_system: 'in_transit',
            kind: 'voyage.departure',
            voyage_id: voyage.id,
          })),
        )
        .execute();
    }
    await trx
      .updateTable('game.ships')
      .set({ docked_city_id: null })
      .where(
        'id',
        'in',
        convoy.map((member) => member.id),
      )
      .execute();
    const fairWind = wind && {
      graceUseId: wind.id,
      graceId: wind.grace_id,
      savedSeconds: raided - seconds,
    };
    if (fairWind)
      await trx
        .updateTable('game.graces_used')
        .set({
          consumed_at: sql<Date>`now()`,
          voyage_id: voyage.id,
          saved_seconds: fairWind.savedSeconds,
        })
        .where('id', '=', fairWind.graceUseId)
        .execute();
    const delaySeconds = stormy - calm;
    if (storm && delaySeconds > 0)
      await trx
        .insertInto('game.event_effects')
        .values(
          convoyVoyageIds.map((voyageId) => ({
            world_id: owned.world_id,
            event_id: storm.id,
            kind: 'voyage_delay',
            voyage_id: voyageId,
            delay_seconds: delaySeconds,
          })),
        )
        .execute();

    const dues = cost.portDues;
    if (cost.totalOboles > 0) {
      // Un compte manquant est une erreur de la base, pas un refus : elle le nomme.
      const accountOf = (column: 'system_key' | 'city_id', value: string) =>
        trx
          .selectFrom('game.accounts')
          .select('id')
          .where('world_id', '=', owned.world_id)
          .where(column, '=', value)
          // Le trésor de la cité, ni sa bourse des PNJ (#632) ni un coffre (#726), quel que soit le rôle de la connexion.
          .where('npc_purse', '=', false)
          .where('bank_id', 'is', null)
          .where('league_id', 'is', null)
          .executeTakeFirstOrThrow(
            () => new Error(`World ${owned.world_id} has no account with ${column} ${value}`),
          );
      const provisions = (await accountOf('system_key', 'sink_voyage_provisions')).id;
      const portDues = (await accountOf('system_key', 'sink_port_dues')).id;
      const cityTreasury = (await accountOf('city_id', input.toCityId)).id;
      const entry = await trx
        .insertInto('game.ledger_entries')
        .values({
          world_id: owned.world_id,
          kind: 'voyage.departure',
          meta: JSON.stringify({
            houseId: owned.house_id,
            shipId: owned.id,
            voyageId: voyage.id,
            provisionsOboles: cost.provisionsOboles,
            portDues: dues,
            ...(escortVoyages.length > 0 && { escorts: escortVoyages }),
          }),
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      // Une ligne de débit de la trésorerie par paiement, chacune vers ses comptes ; une part nulle n'a
      // pas de ligne. L'écriture est équilibrée.
      const lines: [string, number][] = [
        [account.id, -cost.provisionsOboles],
        [provisions, cost.provisionsOboles],
        [account.id, -dues.oboles],
        [portDues, dues.burned],
        [cityTreasury, dues.treasury],
      ];
      await trx
        .insertInto('game.ledger_lines')
        .values(
          lines
            .filter(([, amount]) => amount !== 0)
            .map(([account_id, amount]) => ({ entry_id: entry.id, account_id, amount })),
        )
        .execute();
    }

    const departure = {
      voyageId: voyage.id,
      shipId: owned.id,
      fromCityId: input.fromCityId,
      toCityId: input.toCityId,
      departedAt: voyage.departed_at.toISOString(),
      arrivesAt: voyage.arrives_at.toISOString(),
      cargo: input.cargo,
      provisionsOboles: cost.provisionsOboles,
      ...(escortVoyages.length > 0 && { escorts: escortVoyages }),
    };
    emit({
      type: 'VoyageDeparted',
      payload: {
        ...departure,
        houseId: owned.house_id,
        portDues: dues,
        lossRiskBps,
        ...(storm && delaySeconds > 0 && { storm: { eventId: storm.id, delaySeconds } }),
        ...(conflict &&
          raided > stormy && {
            privateering: { conflictId: conflict.conflict_id, delaySeconds: raided - stormy },
          }),
        ...(fairWind && { fairWind }),
      },
    });
    if (bottomryLoan && terms)
      emit({
        type: 'LoanOfferAccepted',
        payload: {
          ...bottomryLoan,
          rateBps: terms.rateBps,
          termDays: terms.termDays,
          collateral: {
            kind: 'voyage',
            shipId: owned.id,
            fromCityId: input.fromCityId,
            toCityId: input.toCityId,
          },
          houseId: owned.house_id,
          voyageId: voyage.id,
        },
      });
    return {
      ok: true,
      data: {
        ...departure,
        portDuesOboles: dues.oboles,
        costOboles: cost.totalOboles,
        lossRiskBps,
        ...(fairWind && { fairWind }),
        ...(bottomryLoan && { bottomryLoan }),
      },
    };
  },
});
