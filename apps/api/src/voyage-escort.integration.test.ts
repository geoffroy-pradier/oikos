import type { GameConfig } from '@oikos/config';
import { sql } from 'kysely';
import { afterAll, describe, expect, it } from 'vitest';
import {
  appWithConfig,
  balanceOf,
  db,
  departuresOf,
  depart,
  HALOS,
  KALLISTE,
  newShipowner,
  owner,
  send,
  shipOf,
  untouched,
  voyagesOf,
  WORLD,
  type Shipowner,
} from './voyage.integration-fixtures';
import { blessed } from './grace.integration-fixtures';
import { planEvent, waitUntil } from './world-events.integration-fixtures';

// Galère d'escorte et escorte au départ (4.6, #740), contre Supabase local.
afterAll(() => Promise.all([db.destroy(), owner.destroy()]));

/**
 * Deux galères (vitesse 8 000, réductions de 25 % et 50 %, 100 oboles), Kallistè–Elaia à 3 % de risque ; tarifs :
 * provisions 4 et droit de port 10 pour un caboteur, 7 et 3 pour une galère, moitié détruite.
 */
const galleys = (config: GameConfig): GameConfig => {
  const galley = { speedBps: 8_000, purchaseCostOboles: 100, dailyUpkeepOboles: 6 };
  return {
    ...config,
    ships: {
      ...config.ships,
      classes: [
        ...config.ships.classes,
        { ...galley, id: 'galley', capacityUnits: 0, lossRiskReductionBps: 2_500 },
        { ...galley, id: 'trireme', capacityUnits: 0, lossRiskReductionBps: 5_000 },
      ],
      routes: config.ships.routes.map((route) => ({
        ...route,
        provisionsOboles: { coaster: 4, galley: 7, trireme: 7 },
        ...([...route.cities].sort().join(' ') === 'elaia kalliste' && { lossRiskBps: 300 }),
      })),
      portDues: {
        ...config.ships.portDues,
        byClassOboles: { coaster: 10, galley: 3, trireme: 3 },
        burnShareBps: 5_000,
      },
    },
  };
};
const app = appWithConfig(galleys);
/** La même configuration, galères retirées. */
const retired = appWithConfig((config) => {
  const changed = galleys(config);
  return { ...changed, ships: { ...changed.ships, classes: config.ships.classes } };
});

const buy = async (player: Shipowner, classId: string) =>
  (await send(player.user, 'ship.acquire', { classId, expectedCostOboles: 100 }, undefined, app))
    .body.data.shipId as string;
const convoy = (player: Shipowner, escortShipIds: string[], patch = {}, key?: string) =>
  depart(
    player,
    { escortShipIds, expectedCostOboles: 14 + 10 * escortShipIds.length, ...patch },
    key,
    app,
  );

/** Un second caboteur à quai à Kallistè pour la maison, posé par le propriétaire de la base. */
const secondCoaster = async (
  player: Shipowner,
  worldId: string = WORLD,
  cityId: string = KALLISTE,
) =>
  (
    await owner
      .insertInto('game.ships')
      .values({
        world_id: worldId,
        house_id: player.houseId,
        class_id: 'coaster',
        docked_city_id: cityId,
      })
      .returning('id')
      .executeTakeFirstOrThrow()
  ).id;

/** Un monde neuf, Kallistè et Elaia, posé par le propriétaire de la base. */
const ownWorld = async () => {
  const worldId = crypto.randomUUID();
  await owner
    .insertInto('game.worlds')
    .values({ id: worldId, slug: `escort-${worldId.slice(0, 12)}`, name: 'Escorte' })
    .execute();
  const cities = await owner
    .insertInto('game.cities')
    .values(['kalliste', 'elaia'].map((slug) => ({ world_id: worldId, slug, name: slug })))
    .returning(['id', 'slug'])
    .execute();
  const [kalliste, elaia] = ['kalliste', 'elaia'].map(
    (slug) => cities.find((city) => city.slug === slug)?.id ?? '',
  ) as [string, string];
  return { worldId, kalliste, elaia };
};
/** Trésorerie d'une maison, quel que soit son monde. */
const houseBalance = async (houseId: string) =>
  Number(
    (
      await owner
        .selectFrom('game.accounts')
        .select('balance')
        .where('house_id', '=', houseId)
        .where('kind', '=', 'house')
        .executeTakeFirstOrThrow()
    ).balance,
  );
const agoraKey = (worldId: string) => sql`hashtextextended(${`market:${worldId}`}, 0)`;
/** Tient le verrou d'agora du monde dans une transaction ouverte, jusqu'à `release`. */
const holdAgora = async (worldId: string) => {
  let release = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  let held = () => {};
  const holding = new Promise<void>((resolve) => (held = resolve));
  const done = owner.transaction().execute(async (trx) => {
    await sql`select pg_advisory_xact_lock(${agoraKey(worldId)})`.execute(trx);
    held();
    await gate;
  });
  await holding;
  return { release: () => (release(), done) };
};
/** Transactions qui attendent le verrou d'agora du monde (clé sur 64 bits : `classid`, puis `objid`). */
const agoraWaiters = async (worldId: string) =>
  Number(
    (
      await sql<{ waiting: string }>`select count(*) as waiting from pg_locks
        where locktype = 'advisory' and not granted
          and ((classid::bigint << 32) | objid::bigint) = ${agoraKey(worldId)}`.execute(owner)
    ).rows[0]?.waiting,
  );
const until = async (condition: () => Promise<boolean>, timeoutMs = 3_000) => {
  const deadline = Date.now() + timeoutMs;
  while (!(await condition())) {
    if (Date.now() > deadline) throw new Error('condition not met in time');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
};

describe('escorte au départ (#740)', () => {
  it('un caboteur et deux galères partent ensemble, à la vitesse du plus lent, au risque réduit par la meilleure', async () => {
    const player = await newShipowner();
    const [galley, trireme] = [await buy(player, 'galley'), await buy(player, 'trireme')];
    const balance = await balanceOf({ houseId: player.houseId });
    // Le coût vu est celui de tout le convoi : celui du caboteur seul est refusé, sans rien payer.
    expect(
      (await convoy(player, [galley, trireme], { expectedCostOboles: 14 })).body.error?.code,
    ).toBe('PRICE_CHANGED');
    await untouched(player, balance);
    const key = crypto.randomUUID();
    const sailed = await convoy(player, [galley, trireme], {}, key);
    expect(sailed.body.ok).toBe(true);
    const data = sailed.body.data;
    expect([data.provisionsOboles, data.portDuesOboles, data.costOboles, data.lossRiskBps]).toEqual(
      [18, 16, 34, 150],
    );
    // 4 heures à la vitesse 10 000, 5 heures à 8 000.
    expect(Date.parse(data.arrivesAt) - Date.parse(data.departedAt)).toBe(5 * 3_600_000);
    expect(data.escorts.map((escort: { shipId: string }) => escort.shipId)).toEqual([
      galley,
      trireme,
    ]);
    expect(await balanceOf({ houseId: player.houseId })).toBe(balance - 34);
    const [lead] = await voyagesOf(player.shipId);
    for (const galleyId of [galley, trireme]) {
      expect(await shipOf(galleyId)).toEqual({ docked_city_id: null, laid_up_at: null });
      const [escort] = await voyagesOf(galleyId);
      expect(escort).toMatchObject({
        escorted_voyage_id: lead?.id,
        arrives_at: lead?.arrives_at,
        loss_risk_bps: 0,
      });
    }
    // Une seule écriture `voyage.departure`, équilibrée, et un seul `VoyageDeparted`, qui nomme les escortes.
    const { rows } = await sql<{ paid: string; total: string }>`
      select -sum(l.amount) filter (where l.amount < 0) as paid, sum(l.amount) as total
      from game.ledger_entries e join game.ledger_lines l on l.entry_id = e.id
      where e.kind = 'voyage.departure' and e.meta->>'houseId' = ${player.houseId} group by e.id`.execute(
      owner,
    );
    expect(rows.map((row) => [Number(row.paid), Number(row.total)])).toEqual([[34, 0]]);
    expect(await departuresOf(player.houseId)).toEqual([
      expect.objectContaining({
        voyageId: lead?.id,
        provisionsOboles: 18,
        // Chaque navire arrondit sa part détruite pour lui seul : 5 + 2 + 2, et non ⌈16 ÷ 2⌉.
        portDues: { oboles: 16, burned: 9, treasury: 7 },
        lossRiskBps: 150,
        escorts: data.escorts,
      }),
    ]);
    // Rejouée sous la même clé, la commande ne refait rien.
    expect((await convoy(player, [galley, trireme], {}, key)).body.data).toEqual(data);
    expect(await balanceOf({ houseId: player.houseId })).toBe(balance - 34);
  });

  it('une galère s’achète comme un navire, puis part seule, sur lest : elle ne porte aucune cargaison', async () => {
    const player = await newShipowner();
    const [balance, sink] = [
      await balanceOf({ houseId: player.houseId }),
      await balanceOf({ key: 'sink_ship_purchase' }),
    ];
    const trireme = await buy(player, 'trireme');
    // Son prix est détruit, comme celui de tout navire ; elle naît armée, à quai dans la cité de la maison.
    expect(await balanceOf({ houseId: player.houseId })).toBe(balance - 100);
    expect(await balanceOf({ key: 'sink_ship_purchase' })).toBeGreaterThanOrEqual(sink + 100);
    expect(await shipOf(trireme)).toEqual({ docked_city_id: KALLISTE, laid_up_at: null });
    const alone = { shipId: trireme, expectedCostOboles: 10 };
    const loaded = await depart(player, alone, undefined, app);
    expect(loaded.body.error?.code).toBe('CARGO_OVER_CAPACITY');
    const sailed = await depart(player, { ...alone, cargo: [] }, undefined, app);
    // Elle n'a rien à protéger : le risque fixé est le sien, réduit par elle-même.
    expect(sailed.body.data).toMatchObject({ costOboles: 10, lossRiskBps: 150, cargo: [] });
    expect(sailed.body.data).not.toHaveProperty('escorts');
    expect(await shipOf(trireme)).toEqual({ docked_city_id: null, laid_up_at: null });
  });

  it('refuse, sans rien payer ni faire partir, une escorte inconnue, d’une autre maison, indisponible ou qui n’est pas une galère', async () => {
    const [player, rival] = [await newShipowner(), await newShipowner()];
    const [galley, rivalGalley] = [await buy(player, 'galley'), await buy(rival, 'galley')];
    const [elsewhere, laidUp] = [await buy(player, 'galley'), await buy(player, 'galley')];
    await sql`update game.ships set laid_up_at = now() where id = ${laidUp}`.execute(owner);
    const coaster = await secondCoaster(player);
    // La galère `elsewhere` part seule vers Halos : elle est en mer.
    const away = { shipId: elsewhere, cargo: [], toCityId: HALOS, expectedCostOboles: 10 };
    expect((await depart(player, away, undefined, app)).body.ok).toBe(true);
    const balance = await balanceOf({ houseId: player.houseId });
    const refusals = [
      [[crypto.randomUUID()], 'ESCORT_NOT_FOUND'],
      [[galley, rivalGalley], 'ESCORT_NOT_FOUND'],
      [[rival.shipId], 'ESCORT_NOT_FOUND'],
      [[elsewhere], 'ESCORT_NOT_READY'],
      [[galley, laidUp], 'ESCORT_NOT_READY'],
      // Un caboteur porte une cargaison : il n'escorte pas.
      [[galley, coaster], 'ESCORT_NOT_GALLEY'],
    ] as const;
    for (const [escorts, code] of refusals)
      expect([escorts, (await convoy(player, [...escorts])).body.error?.code]).toEqual([
        escorts,
        code,
      ]);
    // Une galère d'une classe retirée de la configuration n'escorte plus.
    const withRetired = { escortShipIds: [galley], expectedCostOboles: 24 };
    expect((await depart(player, withRetired, undefined, retired)).body.error?.code).toBe(
      'ESCORT_NOT_GALLEY',
    );
    expect(await voyagesOf(player.shipId)).toEqual([]);
    expect(await balanceOf({ houseId: player.houseId })).toBe(balance);
    for (const shipId of [player.shipId, galley, coaster, laidUp])
      expect((await shipOf(shipId)).docked_city_id).toBe(KALLISTE);
    expect(await shipOf(rivalGalley)).toEqual({ docked_city_id: KALLISTE, laid_up_at: null });
  });

  it('une galère nommée en majuscules (#1152) escorte comme en minuscules ; en tête et en escorte sous deux casses, refusée', async () => {
    const player = await newShipowner();
    const galley = await buy(player, 'galley');
    const sailed = await convoy(player, [galley.toUpperCase()], {
      shipId: player.shipId.toUpperCase(),
    });
    expect(sailed.body.ok).toBe(true);
    expect(sailed.body.data.escorts).toEqual([{ voyageId: expect.any(String), shipId: galley }]);
    expect(sailed.body.data.lossRiskBps).toBe(225);
    const other = { ...player, shipId: await buy(player, 'trireme') };
    const balance = await balanceOf({ houseId: player.houseId });
    const self = await convoy(other, [other.shipId.toUpperCase()], { cargo: [] });
    expect([self.status, self.body.error?.code]).toEqual([400, 'VALIDATION_FAILED']);
    expect(await voyagesOf(other.shipId)).toEqual([]);
    expect(await shipOf(other.shipId)).toEqual({ docked_city_id: KALLISTE, laid_up_at: null });
    expect(await balanceOf({ houseId: player.houseId })).toBe(balance);
  });

  it('deux départs concurrents qui veulent la même galère : le verrou d’agora les sépare, un seul l’emmène', async () => {
    // Un monde à lui, pour que son verrou d'agora n'attende que ces deux départs.
    const { kalliste, elaia, worldId } = await ownWorld();
    const player = await newShipowner(kalliste);
    const galley = await buy(player, 'galley');
    const second = { ...player, shipId: await secondCoaster(player, worldId, kalliste) };
    const balance = await houseBalance(player.houseId);
    const trip = {
      fromCityId: kalliste,
      toCityId: elaia,
      cargo: [{ goodId: 'wheat', quantity: 10 }],
    };
    // Le verrou d'agora du monde, tenu ailleurs : chaque départ le prend avant la trésorerie, le navire et la galère.
    const agora = await holdAgora(worldId);
    const trips = Promise.all([convoy(player, [galley], trip), convoy(second, [galley], trip)]);
    // Les deux départs l'attendent ensemble : sans lui, ils ne l'attendraient pas, et ce test échouerait ici.
    await until(async () => (await agoraWaiters(worldId)) === 2);
    expect(await shipOf(galley)).toEqual({ docked_city_id: kalliste, laid_up_at: null });
    await agora.release();
    const codes = (await trips).map((sent) => (sent.body.ok ? 'ok' : sent.body.error?.code)).sort();
    // Le second passe après le premier, et lit la galère en mer : refusé sans rien payer.
    expect(codes).toEqual(['ESCORT_NOT_READY', 'ok']);
    expect(await houseBalance(player.houseId)).toBe(balance - 24);
    expect(await voyagesOf(galley)).toHaveLength(1);
  });
});

describe('convoi, tempête et vent favorable (#740)', () => {
  it('une galère à quai dans une autre cité n’escorte pas : refusée sans rien payer', async () => {
    const player = await newShipowner();
    const away = (
      await owner
        .insertInto('game.ships')
        .values({
          world_id: WORLD,
          house_id: player.houseId,
          class_id: 'galley',
          docked_city_id: HALOS,
        })
        .returning('id')
        .executeTakeFirstOrThrow()
    ).id;
    const balance = await balanceOf({ houseId: player.houseId });
    expect((await convoy(player, [away])).body.error?.code).toBe('ESCORT_NOT_READY');
    await untouched(player, balance);
    expect(await shipOf(away)).toEqual({ docked_city_id: HALOS, laid_up_at: null });
  });

  it('la tempête retarde chaque voyage du convoi, le vent favorable raccourcit le convoi une fois', async () => {
    // Un monde à lui, pour que sa tempête ne touche que lui.
    const worldId = crypto.randomUUID();
    await owner
      .insertInto('game.worlds')
      .values({ id: worldId, slug: `escort-${worldId.slice(0, 12)}`, name: 'Escorte' })
      .execute();
    const cities = await owner
      .insertInto('game.cities')
      .values(['kalliste', 'elaia'].map((slug) => ({ world_id: worldId, slug, name: slug })))
      .returning(['id', 'slug'])
      .execute();
    const [kalliste, elaia] = ['kalliste', 'elaia'].map(
      (slug) => cities.find((city) => city.slug === slug)?.id ?? '',
    ) as [string, string];
    const player = await newShipowner(kalliste);
    const galley = await buy(player, 'galley');
    const storm = await planEvent(owner, {
      worldId,
      model: 'storm',
      cityId: elaia,
      otherCityId: kalliste,
      magnitudeBps: 1_000,
      inMs: 1_000,
      lastsMs: 86_400_000,
    });
    // Le vent de Poséidon des grâces d'essai retire 25 % au trajet.
    const offering = { godId: 'poseidon', oboles: 300, goods: [], expectedCharis: 300 };
    expect((await send(player.user, 'temple.makeOffering', offering)).status).toBe(200);
    const invoked = await send(
      player.user,
      'temple.invokeGrace',
      { graceId: 'poseidon_wind', expectedCharisSpent: 150 },
      undefined,
      blessed,
    );
    expect(invoked.status).toBe(200);
    await waitUntil(db, storm.startsAt);
    const trip = { fromCityId: kalliste, toCityId: elaia, cargo: [], expectedCostOboles: 24 };
    const sailed = await convoy(player, [galley], trip);
    expect(sailed.body.ok).toBe(true);
    // 4 h à la vitesse de la galère (8 000) : 18 000 s ; la tempête (+10 %) : 19 800 s ; le vent (−25 %) : 14 850 s.
    const { data } = sailed.body;
    expect(Date.parse(data.arrivesAt) - Date.parse(data.departedAt)).toBe(14_850_000);
    expect(data.fairWind).toMatchObject({ savedSeconds: 4_950 });
    const delays = await owner
      .selectFrom('game.event_effects')
      .select(['voyage_id', 'delay_seconds'])
      .where('event_id', '=', storm.eventId)
      .execute();
    expect(delays.map((row) => [row.voyage_id, row.delay_seconds]).sort()).toEqual(
      [
        [data.voyageId, 1_800],
        [data.escorts[0].voyageId, 1_800],
      ].sort(),
    );
    // Une seule grâce consommée, rattachée au voyage escorté ; la galère arrive avec lui.
    const used = await owner
      .selectFrom('game.graces_used')
      .select(['voyage_id'])
      .where('house_id', '=', player.houseId)
      .where('consumed_at', 'is not', null)
      .execute();
    expect(used).toEqual([{ voyage_id: data.voyageId }]);
    const [escort] = await voyagesOf(galley);
    expect(escort?.arrives_at.toISOString()).toBe(data.arrivesAt);
  });
});
