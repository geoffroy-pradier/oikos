import { afterAll, beforeAll, expect, it } from 'vitest';
import { closeOf, config, openBench, treasuryOf } from './balance/city';
import { winnerOf } from './balance/politics';
import { playWorld } from './balance/run';
import {
  basketDriftBps,
  isWorkshop,
  median,
  PUBLIC_SINKS,
  publish,
  recipeMargins,
  EXCUSED_SHARE_MAX_BPS,
  BASKET_DRIFT_MAX_BPS,
  BASKET_DRIFT_MIN_BPS,
  VITAL_COVERAGE_BPS,
  excusedByLoss,
  excusedShareBps,
  lostCargoPerCarrier,
  LOSS_GRACE_COVERAGE_BPS,
  sinkShares,
  TEMPLE_EXPOSURE_MAX_BPS,
  templeExposureBps,
  templeNet,
} from './balance/measures';
import {
  CARRIERS,
  GAMES_REWARD_OBOLES,
  linkedCities,
  paysGames,
  NPC_HELD,
  SCENARIO,
  SCENARIOS,
  SLUGS,
  WARMUP,
  MEASURED,
  WINDOW,
  worldConfig,
} from './balance/world';
import { sql } from 'kysely';

/*
 * Banc d'équilibrage des quatre cités (#281, docs/specs/05-economie.md 5.2 et 5.5), dans un monde à part, sur
 * la graine `WORLD_SEED` : les quatre cités de la configuration initiale, leurs maisons scriptées selon leur
 * terroir et des armateurs qui ravitaillent les cités importatrices (`balance/world.ts`), jouées comme celles du banc
 * d'une cité de #78 (`balance.integration.test.ts`, qui garde ses bornes). Il tourne dans son propre job `ci`
 * (`pnpm test:balance`), pas avec les tests d'intégration. Il vérifie que le grand livre se rapproche des flux
 * comptés et que chaque cité a tourné, et borne les marges des ateliers (#285), puis l'économie de chaque cité et la
 * masse monétaire du monde (#283). Avec `BALANCE_SCENARIO=twelve`, il joue les douze cités, mêmes bornes, dans le
 * workflow de nuit `balance-nightly` (#712).
 */
const bench = openBench({ config: worldConfig });
beforeAll(() => bench.start());
afterAll(() => bench.stop());

/** Durée maximale du banc, en minutes, selon son scénario : au-delà, le test échoue (le job en laisse davantage). */
const MAX_MINUTES = SCENARIO.maxMinutes;

it(
  `${SCENARIO.name}, 40 jours : grand livre rapproché`,
  { timeout: MAX_MINUTES * 60_000 },
  async () => {
    const run = await playWorld(bench);
    const {
      world,
      settlements,
      stewards,
      operations,
      housing,
      politics,
      liturgies,
      reinvest,
      finance,
      sea,
      games,
      hubris,
      merchants,
      lostAt,
      temple,
      days,
      measured,
      ledger,
      paidFor,
      lastDay,
      measuredFrom,
      acquisitions,
      lodging,
      minutes,
      supplyBefore,
      events,
      wages,
      npc,
      carriers,
      carrierCash,
      carrierWorth,
    } = run;
    expect(ledger.actual).toEqual(ledger.expected);
    expect(ledger.supply).toBe(ledger.mass);
    // Le trésor de chaque cité reçoit la taxe des échanges de son marché, et rien d'autre.
    const treasuries = await treasuryOf(world);
    for (const { city } of settlements)
      expect(treasuries.get(city.cityId), `${city.slug} : trésor`).toBe(
        ledger.treasuries.get(city.cityId) ?? 0,
      );
    expect(minutes).toBeLessThan(MAX_MINUTES);

    // Chaque cité a tourné : des achats de PNJ sur son marché pendant les jours mesurés, payés par sa bourse (#632),
    // une population qui ne s'est pas vidée.
    const bought = await sql<{
      city_id: string;
      gross: string;
    }>`select o.city_id, sum(t.price * t.quantity) as gross
      from game.trades t join game.orders o on o.id = t.sell_order_id
      where t.world_id = ${world.worldId} and t.buy_order_id is null and t.created_at > ${measuredFrom}
      group by o.city_id`.execute(world.db);
    for (const { city } of settlements) {
      const gross = Number(bought.rows.find((row) => row.city_id === city.cityId)?.gross ?? 0);
      expect(gross, `${city.slug} : achats des PNJ`).toBeGreaterThan(0);
      expect(days.at(-1)?.population[city.slug] ?? 0, `${city.slug} : population`).toBeGreaterThan(
        0,
      );
    }
    // Maisons PNJ de secours (8.3, #717), bornes écrites à la main : chaque filière de secours du scénario a sa maison.
    // Celle qu'aucune maison scriptée ne tient (`NPC_HELD`) la tient jusqu'au bout, sites ouverts, et y vend son bien
    // pendant les jours mesurés ; les bornes de sa cité sont celles de toutes (plus bas). Toutes les autres se sont
    // retirées, plus aucun site ouvert, avant la fin de la mise en route.
    const chains = Object.values(worldConfig.npcHouses).flatMap((city) => city.chains);
    expect(npc.houses.size, 'maisons PNJ fondées').toBe(chains.length);
    for (const house of npc.houses.values()) {
      const label = `${house.city.slug}/${house.chainId}`;
      if (
        NPC_HELD.some((held) => held.slug === house.city.slug && held.chainId === house.chainId)
      ) {
        expect(house.sites.length, `${label} : sites ouverts`).toBeGreaterThan(0);
        expect(house.retreatedDay, `${label} : retrait`).toBeUndefined();
        const sold = await sql<{ units: string }>`select coalesce(sum(t.quantity), 0) as units
          from game.trades t join game.orders o on o.id = t.sell_order_id
          where o.house_id = ${house.houseId} and t.created_at > ${measuredFrom}`.execute(world.db);
        expect(Number(sold.rows[0]?.units), `${label} : ventes mesurées`).toBeGreaterThan(0);
      } else expect(house.retreatedDay, `${label} : retrait`).toBeLessThan(WARMUP);
    }
    expect(npc.operations.failed, 'opérations des maisons PNJ').toBe(0);
    expect(acquisitions).toBeGreaterThan(0);
    // Les maisons ont payé les salaires de la configuration, leurs intendants compris, que le rapprochement de la
    // bourse des PNJ compte, et leurs intendants ont exécuté leurs règles.
    expect(wages, 'salaires payés').toBeGreaterThan(0);
    expect(stewards.length).toBeGreaterThan(0);
    expect(operations.acted, 'opérations des intendants').toBeGreaterThan(0);
    expect(operations.failed).toBe(0);
    const unpaid = await sql<{ n: string }>`select count(*) as n from game.stewards
      where world_id = ${world.worldId} and dismissed_at is null and unpaid_since is not null`.execute(
      world.db,
    );
    expect(Number(unpaid.rows[0]?.n), 'intendants impayés').toBe(
      stewards.filter((steward) => steward.hiredDay === WARMUP + MEASURED - 1).length,
    );
    // Vie civique : chaque élection dépouillée a donné la charge au candidat que les bulletins du banc désignent, et
    // chaque décret dont le vote est clos a l'issue que ses votes imposent (adopté et payé, ou rejeté).
    const offices = await sql<{
      election_id: string;
      house_id: string;
    }>`select election_id, house_id
      from game.offices where world_id = ${world.worldId}`.execute(world.db);
    const elected = new Map(offices.rows.map((row) => [row.election_id, row.house_id]));
    let elections = 0;
    for (const [electionId, followed] of politics.elections) {
      if (!elected.has(electionId)) continue;
      elections += 1;
      expect(elected.get(electionId), `archonte de ${followed.cityId}`).toBe(
        winnerOf(followed.candidates).houseId,
      );
    }
    expect(elections, 'élections dépouillées').toBeGreaterThanOrEqual(SLUGS.length);
    const statuses = await sql<{ id: string; status: string }>`select id, status from game.decrees
      where world_id = ${world.worldId}`.execute(world.db);
    const statusOf = new Map(statuses.rows.map((row) => [row.id, row.status]));
    const closed = politics.decrees.filter((decree) => decree.closesAt <= closeOf(world, lastDay));
    for (const decree of closed)
      expect(statusOf.get(decree.decreeId), `${decree.model} de ${decree.cityId}`).toBe(
        decree.adopted ? 'applied' : 'rejected',
      );
    expect(paidFor('public_works'), 'grands travaux payés').toBeGreaterThan(0);
    expect(paidFor('festival'), 'fêtes payées').toBeGreaterThan(0);
    // Le logement a servi par ses trois voies : achats, baux, rénovations ; aucun bail n'a pris fin faute de loyer,
    // aucun bien n'est resté sans entretien payé (le rapprochement du logement des travailleurs le suppose), et
    // des travailleurs sont logés dans chaque cité.
    expect(housing.bought, 'biens achetés').toBeGreaterThan(0);
    expect(housing.leased, 'baux signés').toBeGreaterThan(0);
    expect(housing.renovated, 'biens rénovés').toBeGreaterThan(0);
    expect(lodging, 'hébergement chez les PNJ').toBeGreaterThan(0);
    const strained = await sql<{ n: string }>`select
      (select count(*) from game.leases where world_id = ${world.worldId} and end_reason = 'unpaid')
      + (select count(*) from game.properties where world_id = ${world.worldId} and upkeep_unpaid_since is not null) as n`.execute(
      world.db,
    );
    expect(Number(strained.rows[0]?.n), 'loyers ou entretiens impayés').toBe(0);
    const unhoused = await sql<{ employed: string; unhoused: string }>`
      select sum(employed) as employed, sum(unhoused) as unhoused from game.labor_market
      where world_id = ${world.worldId} and game_day = (select max(game_day) from game.labor_market where world_id = ${world.worldId})`.execute(
      world.db,
    );
    expect(Number(unhoused.rows[0]?.unhoused), 'travailleurs non logés').toBeLessThan(
      Number(unhoused.rows[0]?.employed),
    );
    // Les armateurs ont transporté : leurs navires ont fait des voyages, arrivés avec leur cargaison.
    const sailed = (
      await sql<{ voyages: string; units: string }>`select count(*) as voyages,
        coalesce(sum(c.units), 0) as units
        from game.voyages v left join lateral (select sum(quantity) as units from game.voyage_cargo
          where voyage_id = v.id) c on true
        where v.world_id = ${world.worldId} and v.arrived_at is not null`.execute(world.db)
    ).rows[0];
    expect(Number(sailed?.voyages), 'voyages arrivés').toBeGreaterThan(0);
    expect(Number(sailed?.units), 'unités transportées').toBeGreaterThan(0);
    // Chaque voyage est daté à l'heure de jeu (#663), comme les sites : parti entre le jour 0 et la fin du banc, arrivé
    // au plus un jour après (un caboteur parti le dernier soir est encore en mer), jamais à l'instant réel de la base,
    // qui est des mois après.
    const undated = (
      await sql<{ n: string }>`select count(*) as n from game.voyages
        where world_id = ${world.worldId}
          and not (departed_at between ${closeOf(world, 0)} and ${closeOf(world, lastDay + 1)}
            and arrives_at between departed_at and ${closeOf(world, lastDay + 2)})`.execute(
        world.db,
      )
    ).rows[0];
    expect(Number(undated?.n), 'voyages datés hors de l’heure de jeu').toBe(0);
    // Les événements du monde de la configuration ont été planifiés sur la graine du banc, et joués (7.4).
    expect(
      Object.values(events).reduce((a, b) => a + b, 0),
      'événements planifiés',
    ).toBeGreaterThan(0);

    // Les flux mesurés (mise en route comprise), sommés sur tous les jours, rendent ceux du grand livre : le net de
    // chaque robinet et de chaque puits, relevé sur les lignes du grand livre, est l'opposé du solde de son compte,
    // que le rapprochement tire des flux comptés.
    const expectedNet = Object.fromEntries(
      Object.entries(ledger.expected)
        .filter(([key]) => key !== 'treasury' && key !== 'npc_purse' && key !== 'league_treasury')
        .map(([key, balance]) => [key, 0 - balance]),
    );
    expect(measured).toEqual(expectedNet);

    // Chaque puits qui revient chaque jour a sa part dans la monnaie détruite des jours mesurés (les achats de biens,
    // faits surtout pendant la mise en route, sont comptés par le rapprochement ci-dessus).
    const shares = sinkShares(days)['world'] ?? {};
    for (const key of [
      'sink_property_upkeep',
      'sink_ship_upkeep',
      'sink_voyage_provisions',
      'sink_port_dues',
      ...PUBLIC_SINKS,
    ])
      expect(shares[key] ?? 0, `part de ${key}`).toBeGreaterThan(0);
    expect(shares['estate'], 'part des puits immobiliers').toBeGreaterThan(0);
    expect(shares['public'], 'part des puits publics').toBeGreaterThan(0);

    // Liturgies (#721, 6.4) : des maisons ont été désignées, certaines ont accompli la leur, d'autres s'y sont dérobées et
    // ont été prélevées d'office ; le puits `sink_liturgies` a sa part de la monnaie détruite, et aucun site ni aucun
    // navire ne s'est arrêté faute de trésorerie (une maison qui s'arrête fait échouer le banc : `harvest`, `voyage.depart`).
    expect(liturgies.performed, 'liturgies accomplies').toBeGreaterThan(0);
    expect(liturgies.evaded, 'liturgies éludées').toBeGreaterThan(0);
    // Esquive par le séquestre (#1029) : des maisons ont caché leur dû en ordres d'achat, et le prélèvement l'a repris.
    expect(liturgies.hiddenOboles, 'dû caché en séquestre').toBeGreaterThan(0);
    expect(liturgies.drawnOboles, 'séquestre repris').toBeGreaterThan(0);
    // Hors le capital repris au coffre (#1150) : ce que la clôture ramène du séquestre et des dépôts.
    expect(
      liturgies.drawnOboles - liturgies.vaultDrawnOboles,
      'séquestre repris en entier',
    ).toBeGreaterThanOrEqual(liturgies.hiddenOboles);
    // Aucun achat caché ne survit à la clôture de son échéance, sauf si la trésorerie a couvert tout le dû : le prélèvement
    // ne reprend le séquestre que pour ce qu'elle ne couvre pas (6.4), et ce séquestre n'a rien caché (`coveredOboles`,
    // hors de `hiddenOboles`).
    expect(liturgies.leftHidden, 'achats cachés encore ouverts après leur échéance').toBe(0);
    // Esquives par les stocks et par le coffre (#1150) : des maisons ont acheté de la marchandise avant l'échéance, d'autres
    // ont versé leur trésorerie au capital de la banque qu'elles ont fondée, et le prélèvement en a repris le capital au-dessus
    // de la réserve exigée. Au moins un prélèvement est partiel ou repris sur le coffre.
    expect(liturgies.stockedOboles, 'dû dépensé en marchandise').toBeGreaterThan(0);
    expect(finance.vaults.length, 'banques fondées pour esquiver').toBeGreaterThan(0);
    expect(liturgies.vaultedOboles, 'dû versé au coffre').toBeGreaterThan(0);
    expect(liturgies.vaultDrawnOboles, 'capital repris au coffre').toBeGreaterThan(0);
    expect(
      liturgies.partial + liturgies.vaultLevies,
      'prélèvements partiels ou repris sur le coffre',
    ).toBeGreaterThan(0);
    // Réinvestissement (#1150) : des maisons ont dépensé leur surplus en biens et en navires achetés à la cité.
    expect(reinvest.properties, 'biens achetés du surplus').toBeGreaterThan(0);
    expect(reinvest.ships, 'navires achetés du surplus').toBeGreaterThan(0);
    expect(shares['sink_liturgies'] ?? 0, 'part de sink_liturgies').toBeGreaterThan(0);
    const halted = await sql<{ n: string }>`select
      (select count(*) from game.sites where world_id = ${world.worldId} and halted_at is not null)
      + (select count(*) from game.ships where world_id = ${world.worldId} and laid_up_at is not null) as n`.execute(
      world.db,
    );
    expect(Number(halted.rows[0]?.n), 'sites ou navires arrêtés').toBe(0);

    // Finance (#764, 5.4) : la configuration ouvre le temple et les banques ; des maisons du banc ont emprunté au temple,
    // fondé des banques, déposé et emprunté sur gage ; chaque prêt a été prélevé à son échéance, sans défaut :
    // l'emprunteur du banc ne dépense pas ce qu'il doit. Le droit de fondation, détruit, a sa part dans le rapprochement.
    expect(worldConfig.templeTreasury?.policyRateBps, 'taux directeur').toBeGreaterThan(0);
    expect(finance.templeLoans, 'prêts du temple').toBeGreaterThan(0);
    expect(finance.banks.length, 'banques fondées').toBeGreaterThan(0);
    expect(finance.deposits, 'dépôts').toBeGreaterThan(0);
    expect(finance.pledgedLoans, 'prêts gagés').toBeGreaterThan(0);
    const defaulted = await sql<{ n: string }>`select count(*) as n from game.loans
      where world_id = ${world.worldId} and status = 'defaulted'`.execute(world.db);
    expect(Number(defaulted.rows[0]?.n), 'prêts en défaut').toBe(0);
    const repaid = await sql<{ n: string }>`select count(*) as n from game.loans
      where world_id = ${world.worldId} and status = 'repaid'`.execute(world.db);
    expect(Number(repaid.rows[0]?.n), 'prêts remboursés à leur échéance').toBeGreaterThan(0);
    expect(shares['sink_temple_interest'] ?? 0, 'part de sink_temple_interest').toBeGreaterThan(0);
    // Mer (#764, 4.6, 5.4) : des galères d'escorte ont armé et escorté des départs, des armateurs ont pris des prêts
    // maritimes à des banques, et, à douze cités, les voyages chargés ont couru les risques des routes de la
    // configuration, de quoi perdre au moins une cargaison en moyenne. Les tirages suivent le rang des voyages, que la
    // graine fixe (#1268) : le banc rapporte les pertes réelles sans en exiger, car une autre graine en joue d'autres.
    expect(finance.galleys, 'galères armées').toBeGreaterThan(0);
    expect(sea.escorts, 'voyages d’escorte').toBeGreaterThan(0);
    expect(sea.bottomry, 'prêts maritimes').toBeGreaterThan(0);
    if (SCENARIO === SCENARIOS.twelve)
      expect(
        sea.expectedLost,
        'voyages que les risques font attendre perdus',
      ).toBeGreaterThanOrEqual(1);
    // Le banc à quatre cités joue une perte réelle (#1244, `LOSS_TRIAL`) : sans elle, le plancher de couverture après une perte,
    // la marge de stock des armateurs et la borne des jours excusés ne seraient pas éprouvés. Un calibrage qui change le rang
    // des voyages fait tomber la perte ailleurs, ou nulle part : le banc le dit, il faut alors choisir un autre risque d'essai.
    if (SCENARIO === SCENARIOS.four)
      expect(sea.lost, 'cargaisons perdues en mer (perte d’essai)').toBeGreaterThanOrEqual(1);

    // Armateurs (#1026, 4.6), sans dotation de banc : trésorerie de chacun à la fin de chaque jour, variation sur les
    // dix derniers jours mesurés.
    const [cashBefore, cashAfter] = [carrierCash.at(-1 - WINDOW) ?? [], carrierCash.at(-1) ?? []];
    const [worthBefore, worthAfter] = [
      carrierWorth.at(-1 - WINDOW) ?? [],
      carrierWorth.at(-1) ?? [],
    ];
    const carrierResults = carriers.map((carrier, index) => ({
      carrier: `${carrier.home.slug}<-${carrier.source.slug}${carrier.via ? `/${carrier.via.slug}` : ''}`,
      cash: cashAfter[index] ?? 0,
      perDay: ((cashAfter[index] ?? 0) - (cashBefore[index] ?? 0)) / WINDOW,
      worthPerDay: ((worthAfter[index] ?? 0) - (worthBefore[index] ?? 0)) / WINDOW,
    }));
    console.table(carrierResults);
    const carrierPerDay =
      carrierResults.reduce((sum, result) => sum + result.perDay, 0) / carrierResults.length;
    const carrierWorthPerDay =
      carrierResults.reduce((sum, result) => sum + result.worthPerDay, 0) / carrierResults.length;
    // La cargaison que la mer a prise pendant la fenêtre n'est pas une perte de négoce (#1244, `lostCargoPerCarrier`).
    const lostPerDay = lostCargoPerCarrier(lostAt, lastDay, WINDOW, carriers.length);
    const carrierWorthKeptPerDay = carrierWorthPerDay + lostPerDay;

    // Cités qu'une cargaison perdue en mer laisse manquer : celle d'arrivée et celles que sa cité de départ approvisionne.
    const excused = lostAt.flatMap(({ from, slug, day }) =>
      [slug, ...linkedCities(CARRIERS, from)].map((each) => ({ slug: each, day })),
    );
    const excusedBps = excusedShareBps(
      excused,
      SLUGS,
      days.map((day) => day.day),
    );

    // Mesures publiées.
    const margins = recipeMargins(days.slice(-WINDOW));
    const drift = Object.fromEntries(
      SLUGS.map((slug) => [slug, basketDriftBps(days, slug, WINDOW)]),
    );
    // Création nette du monde (robinets moins puits), par jour, sur une fenêtre de jours mesurés.
    const created = (part: typeof days) =>
      part.reduce(
        (sum, day) => sum + Object.values(day.flows['world'] ?? {}).reduce((a, b) => a + b, 0),
        0,
      ) / part.length;
    const [before, after] = [supplyBefore['world'] ?? 0, days.at(-1)?.supply['world'] ?? 0];
    const gamesNet = days.reduce(
      (sum, day) => sum + (day.flows['world']?.['faucet_games_rewards'] ?? 0),
      0,
    );
    const massBps = Math.round(((after - before) * 10_000) / before);
    // Exposition du temple à un défaut (#1244) : le temple prête sans gage, et un défaut laisse en circulation le principal
    // qui reste dû ; le banc, où aucune maison ne se met en défaut, borne ce que des défauts simultanés laisseraient.
    const templeExposure = templeExposureBps(temple.lent, after);
    expect(templeExposure, 'principal du temple encore dû, part de la masse').toBeLessThanOrEqual(
      TEMPLE_EXPOSURE_MAX_BPS,
    );
    await publish(days, margins, {
      basketDriftBps: drift,
      massBps,
      excusedBps,
      createdPerDay: [
        Math.round(created(days.slice(0, WINDOW))),
        Math.round(created(days.slice(-WINDOW))),
      ],
      minutes: Math.round(minutes * 10) / 10,
      liturgies: { ...liturgies, shareBps: shares['sink_liturgies'] ?? 0 },
      // Réinvestissement du surplus (#1150) : biens et navires achetés à la cité ; la flotte n'est pas publiée, seul son nombre.
      reinvest: { ...reinvest, fleet: reinvest.fleet.length },
      // Net, sur les jours mesurés, du robinet des prêts du temple (principal encore dû) et du puits de leurs intérêts (5.5).
      finance: {
        ...finance,
        banks: finance.banks.length,
        vaults: finance.vaults.length,
        sea,
        temple: templeNet(days),
        policyRateBps: worldConfig.templeTreasury?.policyRateBps,
        outstanding: temple.lent,
        exposureBps: templeExposure,
      },
      // Jeux de l'Olympiade (#1188, 6.6) : Olympiades conclues, rangs classés, et net du robinet des récompenses sur les jours mesurés.
      games: { olympiads: games.olympiads, ranks: games.ranks, net: gamesNet },
      // Marchands (#765, 8.1) : escales, et ventes et achats des maisons à leur prix affiché (robinet et puits des marchands).
      merchants,
      // Hybris et Némésis (#765, 7.2) : maisons par palier le plus haut atteint, présages et offrandes qui les ont évités.
      hubris: {
        tiers: hubris.houses.reduce<Record<number, number>>(
          (by, house) => ({ ...by, [house.peakTier]: (by[house.peakTier] ?? 0) + 1 }),
          {},
        ),
        peak: Math.max(0, ...hubris.houses.map((house) => house.peak)),
        omens: hubris.omens,
        averted: hubris.averted,
        struck: hubris.struck,
        offerings: hubris.offerings,
        offeredOboles: hubris.offeredOboles,
      },
      stewards: stewards.length,
      stewardOperations: operations,
      events,
      carriers: {
        perDay: Math.round(carrierPerDay),
        worthPerDay: Math.round(carrierWorthPerDay),
        lostPerDay: Math.round(lostPerDay),
        results: carrierResults.map((result) => ({
          ...result,
          perDay: Math.round(result.perDay),
          worthPerDay: Math.round(result.worthPerDay),
        })),
      },
      voyages: Number(sailed?.voyages),
      units: Number(sailed?.units),
      npcHouses: Object.fromEntries(
        [...npc.houses.values()].map((house) => [
          `${house.city.slug}/${house.chainId}`,
          {
            retreatedDay: house.retreatedDay ?? null,
            open: house.sites.length,
            dissolved: house.dissolved,
          },
        ]),
      ),
      npcOperations: npc.operations,
    });

    // Jeux (#1188) : le banc franchit la bascule d'Olympiade, l'étape la conclut, et ce que le robinet a créé sur les jours
    // mesurés est ce que le palmarès a récompensé (le rapprochement du grand livre l'a déjà opposé à la masse et aux trésors).
    // Tant que la configuration tient toutes les récompenses à zéro, le banc joue la sienne : le robinet paie, et au plus un rang par épreuve.
    expect(games.olympiads, 'Jeux : Olympiades conclues').toBeGreaterThanOrEqual(1);
    expect(gamesNet, 'Jeux : net du robinet des récompenses').toBe(games.total);
    if (!paysGames(config.games)) {
      expect(gamesNet, 'Jeux : net du robinet des récompenses').toBeGreaterThan(0);
      expect(gamesNet, 'Jeux : net du robinet des récompenses').toBeLessThanOrEqual(
        games.olympiads * (worldConfig.games?.events.length ?? 0) * GAMES_REWARD_OBOLES,
      );
    }

    // Marchands (#765, 8.1, 5.5) : la configuration les fait escaler ; des maisons leur vendent (robinet
    // `faucet_merchant_purchases`) et leur achètent (puits `sink_merchant_sales`), que le rapprochement a comptés.
    expect(merchants.visits, 'escales des marchands').toBeGreaterThan(0);
    expect(merchants.soldOboles, 'ventes aux marchands').toBeGreaterThan(0);
    expect(merchants.boughtOboles, 'achats aux marchands').toBeGreaterThan(0);

    // Hybris et Némésis (#765, 7.2) : la configuration fait monter la jauge des maisons qui dominent un marché ; l'une
    // d'elles atteint un palier et reçoit un présage. Le banc redistribue toujours (`answerOmen`) : aucune sanction ne frappe.
    const warned = hubris.houses.filter(
      (house) => house.market > 0 && house.peakTier >= 1 && house.omens > 0,
    );
    expect(warned.length, 'maisons dominantes à un palier d’Hybris, averties').toBeGreaterThan(0);
    expect(hubris.offerings, 'offrandes faites contre un présage').toBeGreaterThan(0);
    expect(hubris.struck, 'sanctions de Némésis').toBe(0);

    // Le rôle d'armateur ne perd pas d'argent en moyenne (#1026) : sur les dix derniers jours mesurés, la fortune de négoce
    // d'un armateur (trésorerie et marchandise au prix de référence, hors récolte invendable de son site, liturgies
    // versées remises en compte : un devoir civique n'est pas une perte de négoce, #1058) ne baisse pas, en moyenne. La trésorerie seule varie de centaines d'oboles par jour selon le stock du soir : la
    // fortune est la mesure juste du gain, pas une borne plus lâche. La trésorerie reste publiée dans le rapport.
    expect(
      carrierWorthKeptPerDay,
      'armateurs : variation moyenne de la fortune de négoce par jour, cargaisons perdues rendues',
    ).toBeGreaterThanOrEqual(0);

    // Marges des ateliers (#285, 4.3), borne écrite à la main : aux prix du monde des dix derniers jours, la marge nette
    // quotidienne d'un site de chaque recette d'atelier est entre la moitié et le double de la médiane de celle des
    // sites de matières premières. Aucune voie n'écrase l'autre (01, pilier 2). Celles du terroir des cités du
    // scénario : les matières premières de #708 ne s'y produisent pas, et n'auraient que leur prix de référence.
    const worldMargins = margins['world'] ?? {};
    const primary = median(
      config.recipes
        .filter((recipe) => !isWorkshop(recipe))
        .filter((recipe) => worldConfig.cities.some((city) => city.terroir?.includes(recipe.id)))
        .map((recipe) => worldMargins[recipe.id] ?? 0),
    );
    for (const recipe of config.recipes.filter(isWorkshop)) {
      expect(worldMargins[recipe.id], `marge de ${recipe.id}`).toBeGreaterThanOrEqual(primary / 2);
      expect(worldMargins[recipe.id], `marge de ${recipe.id}`).toBeLessThanOrEqual(primary * 2);
    }

    // La grâce d'une perte ne vide pas la borne de 98 % (#1244) : au plus `EXCUSED_SHARE_MAX_BPS` des jours-cités mesurés.
    expect(excusedBps, 'part des jours-cités excusés par une perte en mer').toBeLessThanOrEqual(
      EXCUSED_SHARE_MAX_BPS,
    );
    // Bornes de #283 (5.5), écrites à la main, dans chaque cité, celles de la cité prototype (#78) : le coût du panier
    // des dix derniers jours mesurés est de 0 à 2 % au-dessus de celui des dix premiers, chaque bien du panier s'y
    // échangeant ; les besoins vitaux de chaque classe sont couverts à 98 % au moins chaque jour mesuré, sauf, à 95 %
    // au moins, les jours qu'une cargaison perdue en mer excuse (#764, `excusedByLoss`, `LOSS_GRACE_COVERAGE_BPS`) ; la population ne baisse pas.
    // Le banc à quatre cités mesure 0 partout : il garde 0 ; à douze cités, `BASKET_DRIFT_MIN_BPS` (mesure d'Elaia, #1244).
    const driftMin = SCENARIO === SCENARIOS.twelve ? BASKET_DRIFT_MIN_BPS : 0;
    for (const slug of SLUGS) {
      expect(drift[slug], `${slug} : coût du panier`).not.toBeNull();
      expect(drift[slug], `${slug} : coût du panier`).toBeGreaterThanOrEqual(driftMin);
      expect(drift[slug], `${slug} : coût du panier`).toBeLessThanOrEqual(BASKET_DRIFT_MAX_BPS);
      for (const day of days) {
        expect(
          Object.keys(day.coverage[slug] ?? {}),
          `${slug} : couverture mesurée, jour ${day.day}`,
        ).not.toHaveLength(0);
        const floor = excusedByLoss(excused, slug, day.day)
          ? LOSS_GRACE_COVERAGE_BPS
          : VITAL_COVERAGE_BPS;
        for (const [classId, coverage] of Object.entries(day.coverage[slug] ?? {}))
          expect(
            coverage,
            `${slug} : couverture de ${classId}, jour ${day.day}`,
          ).toBeGreaterThanOrEqual(floor);
      }
      expect(days.at(-1)?.population[slug], `${slug} : population`).toBeGreaterThanOrEqual(
        days[0]?.population[slug] ?? Infinity,
      );
    }
    // Masse du monde (5.5). Borne contre l'emballement, de chaque scénario : sur les 30 jours mesurés, elle croît de
    // moins de 200 %, ce que ferait le seul revenu public de 30 jours sans aucun puits ; et sa création nette
    // quotidienne des dix derniers jours ne dépasse pas 110 % de celle des dix premiers. Depuis #721, le banc à douze
    // cités tient la borne des liturgies, écrite à la main : de −5 % à +25 % sur les 30 jours mesurés.
    if (SCENARIO === SCENARIOS.twelve) {
      expect(massBps, 'masse du monde').toBeGreaterThanOrEqual(-500);
      expect(massBps, 'masse du monde').toBeLessThanOrEqual(2_500);
    } else expect(massBps, 'masse du monde').toBeLessThan(20_000);
    expect(created(days.slice(-WINDOW)), 'création nette').toBeLessThanOrEqual(
      created(days.slice(0, WINDOW)) * 1.1,
    );
  },
);
