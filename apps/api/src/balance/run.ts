import { tickStart } from '@oikos/sim';
import { sql } from 'kysely';
import {
  closeDay,
  cash,
  closeOf,
  config,
  createWorld,
  foundHouses,
  harvest,
  lastSeq,
  MINUTE,
  reconcile,
  tickDay,
  upkeepDue,
  wagesDue,
  stewardWageOf,
  wageOf,
  type Bench,
  type City,
} from './city';
import { housingMorning, lodgingDue, newHousing, propertyUpkeepDue } from './housing';
import { dateCitizens, dateMetics } from './calendar';
import { newPolitics, politicsMorning, settled } from './politics';
import { morning, seller, type Seller } from './strategy';
import { actAfterTick, hireSteward, type Steward } from './steward';
import {
  carrierMorning,
  carrierStep,
  seaRoles,
  newVoyageCosts,
  liturgiesPaid,
  resaleOf,
  shipUpkeepDue,
  tradeStockValue,
  type Carrier,
} from './carrier';
import { countLevy, hideFromLevy, liturgyMorning, newLiturgies, openHidden } from './liturgy';
import {
  FINANCE_FROM,
  financeMorning,
  foundBanks,
  lostArrivals,
  newFinance,
  seaBalance,
  templeBalance,
} from './finance';
import {
  evasionOf,
  foundVault,
  hideInVault,
  recoverVault,
  stockFromLevy,
  vaultLevies,
} from './evasion';
import { gamesBalance } from './games';
import { merchantMorning, newMerchants, planMerchants } from './merchants';
import { answerOmen, dateTrades, hubrisBalance, newHubris } from './hubris';
import { planEvents } from './events';
import { newNpcBench, npcAfterClose, npcAfterTick } from './npc';
import { newReinvest, reinvestMorning, reinvests, reinvestUpkeepDue } from './reinvest';
import { newTrace, withDiagnostic, type BenchTrace } from './diagnostic';
import { measureDay, netInputs, npcDailyDemand, type DayMeasure } from './measures';
import {
  CARRIER,
  CARRIERS,
  MEASURED,
  SETTLEMENTS,
  SLUGS,
  WARMUP,
  WORLD_SEED,
  WORLD_STEPS,
  type Settlement,
} from './world';

/** Paramètres d'une partie du banc des quatre cités : les valeurs par défaut sont celles du banc de `ci`. */
export interface PlayOptions {
  /** Jours de mise en route, non mesurés. */
  warmup?: number;
  /** Jours mesurés. */
  measured?: number;
  /** Graine du monde : mêmes graine et configuration, même partie. */
  seed?: string;
}

/**
 * Joue un monde neuf des quatre cités (maisons scriptées par terroir, armateurs, intendants, logement, vie
 * civique) avec la configuration du banc, jour après jour, et rend tout ce que le banc de `ci` vérifie et que
 * le simulateur publie. Aucune vérification d'équilibrage ici : seules les gardes de la mécanique du banc lèvent.
 */
export function playWorld(bench: Bench, options: PlayOptions = {}) {
  const trace = newTrace(options.seed ?? WORLD_SEED);
  return withDiagnostic(trace, () => play(bench, options, trace));
}

async function play(bench: Bench, options: PlayOptions, trace: BenchTrace) {
  const warmup = options.warmup ?? WARMUP;
  const measuredDays = options.measured ?? MEASURED;
  const startedAt = Date.now();
  const cities = await createWorld(bench, warmup + measuredDays, SLUGS, options.seed ?? WORLD_SEED);
  const settlements: Settlement[] = [];
  for (const city of cities)
    settlements.push({
      city,
      houses: (await foundHouses(city, SETTLEMENTS[city.slug] ?? [])).map(seller),
    });
  const [world] = cities;
  if (!world) throw new Error('No city created');
  trace.firstDay = world.firstDay;
  // Armateurs : des maisons de leur cité d'attache, avec le site de départ de la cité ; chacun porte une part de la
  // demande de chaque bien vers chaque port, partagée entre tous ceux qui l'y portent.
  const carriers: Carrier[] = [];
  // Finance (#764) : prêts du temple, banques, dépôts, prêts gagés et prêts maritimes ; les armateurs en tiennent les rôles de mer.
  const finance = newFinance();
  const carriedBy = new Map<string, number>();
  for (const spec of CARRIERS)
    for (const [slug, goods] of [
      [spec.home, spec.toHome],
      [spec.source, spec.toSource],
    ] as const)
      for (const goodId of goods)
        carriedBy.set(`${slug}/${goodId}`, (carriedBy.get(`${slug}/${goodId}`) ?? 0) + spec.count);
  const cityOf = (slug: string) => {
    const found = cities.find((city) => city.slug === slug);
    if (!found) throw new Error(`No city ${slug}`);
    return found;
  };
  for (const spec of CARRIERS) {
    const [home, source] = [cityOf(spec.home), cityOf(spec.source)];
    const shares = (city: City, goods: readonly string[]) =>
      new Map(goods.map((goodId) => [goodId, 1 / (carriedBy.get(`${city.slug}/${goodId}`) ?? 1)]));
    for (const [line, house] of (
      await foundHouses(home, [{ ...CARRIER, count: spec.count }])
    ).entries()) {
      carriers.push({
        ...seller(house),
        home,
        source,
        ...(spec.via ? { via: cityOf(spec.via) } : {}),
        deliver: new Map([
          [home.cityId, shares(home, spec.toHome)],
          [source.cityId, shares(source, spec.toSource)],
        ]),
        waitedHours: 0,
        paid: newVoyageCosts(),
        ...seaRoles(spec.count, line),
        finance,
      });
    }
  }
  // Demande d'un jour d'une cité : celle de ses PNJ, et les intrants que ses maisons scriptées ne produisent pas.
  const inputs = new Map(
    cities.map((city) => [city.cityId, netInputs(SETTLEMENTS[city.slug] ?? [])]),
  );
  const ownDemand = async (city: City) => {
    const demand = await npcDailyDemand(city);
    for (const [goodId, quantity] of inputs.get(city.cityId) ?? [])
      demand.set(goodId, (demand.get(goodId) ?? 0) + quantity);
    return demand;
  };
  // Relais (`CARRIERS`, #712) : la demande d'une cité compte, pour chaque bien qu'un armateur en porte vers une autre,
  // celle de cette autre cité. Aucun armateur des quatre premières cités ne livre un bien qu'on relaie de sa cité.
  const relayed = CARRIERS.flatMap((spec) => [
    { from: spec.source, to: spec.home, goods: spec.toHome },
    { from: spec.home, to: spec.source, goods: spec.toSource },
  ]);
  const demandOf = async (city: City) => {
    const demand = await ownDemand(city);
    for (const { from, to, goods } of relayed) {
      if (from !== city.slug) continue;
      const far = await ownDemand(cityOf(to));
      for (const goodId of goods)
        demand.set(goodId, (demand.get(goodId) ?? 0) + (far.get(goodId) ?? 0));
    }
    return demand;
  };
  const houses = [...settlements.flatMap((settlement) => settlement.houses), ...carriers];
  // Maisons et leur cité.
  const residents = [
    ...settlements.flatMap(({ city, houses: own }) => own.map((house) => ({ city, house }))),
    ...carriers.map((carrier) => ({ city: carrier.home, house: carrier as Seller })),
  ];
  /** Maisons des cités, avant les armateurs dans `residents`. */
  const housesCount = settlements.reduce((sum, { houses: own }) => sum + own.length, 0);
  const housing = newHousing();
  const politics = newPolitics();
  // Liturgies (#721) : ce que les maisons ont payé, accomplies ou prélevées d'office, et celles que la stratégie a déjà vues.
  const liturgies = newLiturgies();
  const seenLiturgies = new Set<string>();
  // Esquives (#1029, #1150) : une maison des cités sur `EVADE_EVERY` se dérobe toujours, par le séquestre, les stocks ou
  // le coffre de sa banque ; un armateur, dont la trésorerie est son fonds de roulement (sa dotation de départ), non.
  const evasion = (rank: number) => {
    const resident = residents[rank];
    return resident && evasionOf(rank, housesCount, resident.house.role);
  };
  // Réinvestissement (#1150) : d'autres maisons des cités dépensent leur surplus en biens et en navires.
  const reinvest = newReinvest();
  // Hybris (#765) : présages vus et offrandes faites pour les éviter.
  const hubris = newHubris();
  // Marchands (#765) : escales planifiées par le banc, et ce que ses maisons leur ont vendu et acheté.
  const merchants = newMerchants();
  // Dépôts (#764) : les maisons qui ont déjà déposé ; leur rang parmi toutes les maisons du banc désigne leurs rôles de finance.
  const deposited = new Set<string>();
  const rankOf = new Map(residents.map(({ house }, rank) => [house.houseId, rank]));
  // Maisons PNJ de secours (#717), que fonde la clôture : récoltées par le banc, leurs flux comptés après chaque clôture.
  const npc = newNpcBench();
  // Métèques arrivés au jour 0 de jeu : la clôture les promeut citoyens après `politics.meticDays` jours.
  for (const city of cities) await dateMetics(city, closeOf(city, 0));

  const days: DayMeasure[] = [];
  const measured: Record<string, number> = {};
  const stewards: Steward[] = [];
  const operations = { acted: 0, refused: 0, failed: 0 };
  let [seq, at, upkeep, acquisitions, ships] = [await lastSeq(world), new Date(0), 0, 0, 0];
  let [wages, estateUpkeep, lodging, shipUpkeep] = [0, 0, 0, 0];
  /** Événements du monde planifiés par le banc (7.4), par modèle. */
  const events: Record<string, number> = {};
  /** Instant de jeu du premier jour mesuré : les échanges sont datés de leur jour de jeu (`dateTrades`, #765). */
  let measuredFrom = new Date(0);
  /** Trésorerie de chaque armateur à la fin de chaque jour de jeu, dans l'ordre de `carriers` (mise en route comprise). */
  const carrierCash: number[][] = [];
  /** Fortune de négoce de chaque armateur à la fin de chaque jour de jeu : trésorerie, marchandise de négoce (`tradeStockValue`) et liturgies versées (`liturgiesPaid`, #1058). */
  const carrierWorth: number[][] = [];
  /** Monnaie en circulation à la fin de la mise en route, par cité et pour le monde : la base des jours mesurés. */
  let supplyBefore: Record<string, number> = {};
  for (let day = 0; day < warmup + measuredDays; day++) {
    upkeep += upkeepDue(world, houses, day);
    estateUpkeep += propertyUpkeepDue(world, housing, day);
    for (const carrier of carriers) shipUpkeep += shipUpkeepDue(carrier, closeOf(world, day));
    shipUpkeep += reinvestUpkeepDue(world, reinvest, day);
    // Salaires de la clôture : les travailleurs des sites, et les intendants embauchés avant elle (payés d'avance).
    for (const { city, house } of residents) wages += wagesDue(world, [house], day, wageOf(city));
    wages += stewards.filter((steward) => steward.hiredDay < day).length * stewardWageOf(world);
    trace.day = day;
    const closed = await closeDay(world, day);
    trace.close = closed.summary;
    countLevy(liturgies, closed.summary);
    const hidden = await openHidden(world, closeOf(world, day - 1), closeOf(world, day));
    liturgies.leftHidden += hidden.left;
    liturgies.covered += hidden.covered;
    liturgies.coveredOboles += hidden.coveredOboles;
    liturgies.hiddenOboles -= hidden.coveredOboles;
    // Les maisons PNJ après la clôture, qui les fonde et les retire avant le marché du travail et l'entretien : ce
    // qu'elle leur a fait payer est ce que leurs sites ouverts doivent. L'hébergement, dont le prix compte leurs
    // travailleurs, se compte donc après elle, sur les logements tels qu'elle les a laissés (usure du jour faite).
    await npcAfterClose(world, cities, npc, day, closed.summary);
    const npcResidents = [...npc.houses.values()].map((house) => ({ city: house.city, house }));
    for (const { city, house } of npcResidents) {
      upkeep += upkeepDue(world, [house], day);
      wages += wagesDue(world, [house], day, wageOf(city));
    }
    lodging += await lodgingDue(world, [...residents, ...npcResidents], day, false);
    // Événements que cette clôture aurait planifiés si elle était jouée à son heure (7.3).
    for (const event of await planEvents(world, cities, day))
      events[event.model] = (events[event.model] ?? 0) + 1;
    merchants.visits += await planMerchants(world, cities, day);
    await dateCitizens(world, closeOf(world, day));
    const now = new Date(closeOf(world, day).getTime() + MINUTE);
    for (const house of npc.houses.values()) await harvest(house.city, house, now);
    // Liturgies que cette clôture a désignées : accomplies ou éludées selon la stratégie.
    for (const [rank, { city, house }] of residents.entries())
      await liturgyMorning(city, house, now, liturgies, seenLiturgies, !!evasion(rank));
    for (const { city, house } of residents) await answerOmen(city, house, now, hubris);
    // Esquive par le coffre (#1150) : la banque de l'esquive se fonde, et rend chaque matin ce que le prélèvement y a laissé.
    for (const [rank, { city, house }] of residents.entries())
      if (evasion(rank) === 'vault') {
        await recoverVault(city, house, closeOf(world, day + 1), finance);
        await foundVault(city, house, day, finance);
      }
    if (day >= FINANCE_FROM)
      await foundBanks(settlements, finance, (id) => evasion(rankOf.get(id) ?? -1) === 'vault');
    for (const { city, houses: own } of settlements)
      for (const house of own)
        acquisitions += await morning(city, house, now, async () => {
          await financeMorning(
            city,
            house,
            rankOf.get(house.houseId) ?? 0,
            day,
            now,
            finance,
            deposited,
          );
          await merchantMorning(city, house, now, merchants);
        });
    for (const { city, houses: own } of settlements)
      for (const house of own) {
        const hired = await hireSteward(city, house, day, now, stewards);
        if (hired) stewards.push(hired);
      }
    // Logement : un armateur loue pour ses travailleurs, il n'achète pas ; sa trésorerie sert à ses cargaisons.
    for (const { city, house } of residents)
      await housingMorning(city, house, now, housing, !carriers.includes(house as Carrier));
    for (const [rank, { city, house }] of residents.entries())
      if (reinvests(rank, housesCount)) await reinvestMorning(city, house, now, reinvest, housing);
    for (const { city, houses: own } of settlements)
      await politicsMorning(
        city,
        [...own, ...carriers.filter((carrier) => carrier.home.cityId === city.cityId)],
        now,
        politics,
      );
    // Esquive (#1029, #1150) : la veille de l'échéance, après ses achats du matin, une maison qui élude cache le dû en
    // séquestre ou au coffre de sa banque.
    for (const [rank, { city, house }] of residents.entries())
      if (evasion(rank) === 'escrow')
        liturgies.hiddenOboles += await hideFromLevy(city, house, closeOf(world, day + 1));
      else if (evasion(rank) === 'vault')
        liturgies.vaultedOboles += await hideInVault(city, house, closeOf(world, day + 1), finance);
    for (const carrier of carriers) {
      await merchantMorning(carrier.home, carrier, now, merchants, resaleOf(carrier));
      ships += await carrierMorning(carrier, now, demandOf);
    }
    // Un tick d'une heure par heure du jour de jeu : 24, sauf au changement d'heure.
    const hours =
      (closeOf(world, day + 1).getTime() - closeOf(world, day).getTime()) / (60 * MINUTE);
    const ticks = await tickDay(world, day, WORLD_STEPS, async (index) => {
      const loaded = await bench.loader.at();
      const run = await actAfterTick(world, loaded, index);
      for (const key of ['acted', 'refused', 'failed'] as const) operations[key] += run[key];
      await npcAfterTick(world, loaded, index, npc);
      // Armateurs : un pas à mi-chemin du tick suivant.
      const at = new Date(tickStart(index, config.clock.tickMinutes).getTime() + 30 * MINUTE);
      for (const carrier of carriers) await carrierStep(carrier, at, demandOf);
    });
    if (ticks !== hours) throw new Error(`Day ${day}: ${ticks} ticks played, ${hours} expected`);
    // Esquive par les stocks (#1150) : le soir de la veille de l'échéance, une maison qui élude achète ce qui reste en vente
    // dans sa cité.
    for (const [rank, { city, house }] of residents.entries())
      if (evasion(rank) === 'stock')
        liturgies.stockedOboles += await stockFromLevy(city, house, closeOf(world, day + 1), seq);
    // Échanges du jour ramenés à leur jour de jeu, que la jauge d'Hybris des clôtures suivantes lit (#765).
    await dateTrades(world, seq, now);
    // Mesures du jour ; la mise en route n'est pas publiée, mais le rang et l'instant avancent.
    const measure = await measureDay(settlements, day, { seq, at });
    [seq, at] = [
      await lastSeq(world),
      (await sql<{ now: Date }>`select clock_timestamp() as now`.execute(world.db)).rows[0]?.now ??
        at,
    ];
    for (const [key, net] of Object.entries(measure.flows['world'] ?? {}))
      measured[key] = (measured[key] ?? 0) + net;
    carrierCash.push(
      await Promise.all(carriers.map((carrier) => cash(carrier.home, carrier.houseId))),
    );
    carrierWorth.push(
      await Promise.all(
        carriers.map(
          async (carrier, index) =>
            (carrierCash.at(-1)?.[index] ?? 0) +
            (await tradeStockValue(carrier)) +
            (await liturgiesPaid(carrier)),
        ),
      ),
    );
    if (day >= warmup) days.push(measure);
    if (day === warmup - 1) [measuredFrom, supplyBefore] = [closeOf(world, warmup), measure.supply];
  }

  // Décrets de dépense réglés par les clôtures jouées : leur montant sort du trésor de leur cité, vers son puits.
  const lastDay = warmup + measuredDays - 1;
  const paid = settled(world, politics, lastDay);
  const drawn = new Map<string, number>();
  for (const decree of paid)
    drawn.set(decree.cityId, (drawn.get(decree.cityId) ?? 0) + decree.amountOboles);
  // Coûts des voyages (4.6) : provisions et part détruite du droit de port, part versée au trésor d'arrivée.
  const voyages = newVoyageCosts();
  for (const { paid: costs } of carriers) {
    voyages.provisions += costs.provisions;
    voyages.portDuesBurned += costs.portDuesBurned;
    for (const [cityId, oboles] of costs.treasuries)
      voyages.treasuries.set(cityId, (voyages.treasuries.get(cityId) ?? 0) + oboles);
  }
  const paidFor = (model: string) =>
    paid
      .filter((decree) => decree.model === model)
      .reduce((sum, decree) => sum + decree.amountOboles, 0);

  // Robinets, puits et trésors des cités rapprochés des flux comptés ; puis la masse en circulation.
  const temple = await templeBalance(world);
  const sea = await seaBalance(world);
  const games = await gamesBalance(world);
  const lostAt = await lostArrivals(world);
  const drawnFromVaults = await vaultLevies(world);
  liturgies.vaultLevies = drawnFromVaults.levies;
  liturgies.vaultDrawnOboles = drawnFromVaults.oboles;
  const nemesis = await hubrisBalance(world);
  const ledger = await reconcile(
    world,
    houses.length,
    {
      sink_upkeep: upkeep,
      sink_site_acquisition: acquisitions,
      sink_ship_purchase: ships + reinvest.shipOboles,
      sink_ship_upkeep: shipUpkeep,
      sink_voyage_provisions: voyages.provisions,
      sink_port_dues: voyages.portDuesBurned,
      sink_property_purchase: housing.purchased + reinvest.propertyOboles,
      sink_property_works: housing.works,
      sink_property_upkeep: estateUpkeep,
      sink_public_works: paidFor('public_works'),
      sink_festivals: paidFor('festival'),
      sink_npc_house_surplus: npc.sunk,
      // Le prélèvement d'office est compté par `reconcile`, d'après les clôtures de `closeDay`.
      sink_liturgies: liturgies.performedOboles,
      // Prêts (#764) : les intérêts du temple, lus sur la table des prêts, et les droits de fondation des banques.
      sink_temple_interest: temple.interest,
      sink_bank_charter: finance.charterOboles,
      // Hybris (#765) : offrandes faites pour éviter un présage, et amendes des procès de Némésis, lues sur les présages.
      sink_offerings: hubris.offeredOboles,
      sink_nemesis: nemesis.fines,
      // Marchands (#765) : ce que les maisons leur ont acheté.
      sink_merchant_sales: merchants.boughtOboles,
    },
    drawn,
    // Salaires (intendants compris) et hébergement vont aux bourses des PNJ (#632), sans rien détruire.
    wages + lodging,
    voyages.treasuries,
    npc.grant,
    temple.lent,
    games,
    merchants.soldOboles,
  );
  return {
    world,
    cities,
    settlements,
    /** Maisons du banc, puis ses maisons PNJ (#717), dans l'ordre de leur cité et de leur filière : un rang stable. */
    houses: [...houses, ...npc.houses.values()],
    carriers,
    carrierCash,
    carrierWorth,
    stewards,
    operations,
    npc,
    housing,
    politics,
    liturgies,
    reinvest,
    finance,
    /** Principal du temple encore dû à la fin de la partie, et intérêts détruits : l'exposition à un défaut (#1244). */
    temple,
    sea,
    games,
    merchants,
    hubris: { ...nemesis, offerings: hubris.offerings, offeredOboles: hubris.offeredOboles },
    lostAt,
    days,
    /** Net de chaque robinet et de chaque puits du monde, mise en route comprise. */
    measured,
    ledger,
    paidFor,
    lastDay,
    measuredFrom,
    supplyBefore,
    acquisitions,
    wages,
    lodging,
    shipUpkeep,
    voyages,
    events,
    minutes: (Date.now() - startedAt) / 60_000,
  };
}
export type WorldRun = Awaited<ReturnType<typeof playWorld>>;
export type { City };
