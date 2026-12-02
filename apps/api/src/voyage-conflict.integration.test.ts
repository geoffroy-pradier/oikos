import { randomUUID } from 'node:crypto';
import { ensureInitialConfig, INITIAL_CONFIG, shipRoute } from '@oikos/config';
import { voyageArrivals } from '@oikos/engine';
import {
  convoyDurationSeconds,
  createRng,
  departureCost,
  embargoedPortDuesCoefficientBps,
  tickIndexAt,
  tickStart,
} from '@oikos/sim';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { newWorld } from './city-decree.integration-fixtures';
import { TEST_CONFIG } from './test-config';
import { appWithConfig, db, give, owner, pricedConfig, send } from './voyage.integration-fixtures';

// Effets des conflits au départ d'un navire (4.6, 5.6, 6.5, #741), contre Supabase local. Chaque test a son monde,
// Kallistè et Elaia ; Elaia déclare un conflit à Kallistè, posé garde levée, fini de même.
// La feuille de départ lit les taux par la configuration en vigueur en base (#742).
beforeAll(() => ensureInitialConfig(db, INITIAL_CONFIG));
afterAll(() => Promise.all([db.destroy(), owner.destroy()]));

/** 30 de provisions ; droit de port de 41 à ×1,25 à Elaia, moitié détruite. */
const priced = appWithConfig(pricedConfig(30, 41, 12_500));
/** Les mêmes tarifs, et une remise de 25 % entre membres d'une ligue. */
const leagued = appWithConfig((config) => ({
  ...pricedConfig(30, 41, 12_500)(config),
  leagues: { portDuesDiscountBps: 2_500 },
}));
/** Les mêmes tarifs, et Kallistè–Elaia à 3 % de risque, majoré de 12 % pendant une tempête. */
const risky = appWithConfig((config) => {
  const base = pricedConfig(30, 41, 12_500)(config);
  const routes = base.ships.routes.map((route) =>
    [...route.cities].sort().join(' ') === 'elaia kalliste'
      ? { ...route, lossRiskBps: 300, stormLossRiskBps: 1_200 }
      : route,
  );
  return { ...base, ships: { ...base.ships, routes } };
});
const { tickMinutes } = TEST_CONFIG.config.clock;
/** Trajet de Kallistè à Elaia d'un caboteur, par temps calme, en secondes. */
const CALM = convoyDurationSeconds(shipRoute(TEST_CONFIG.config, 'kalliste', 'elaia')?.hours ?? 0, [
  TEST_CONFIG.config.ships.classes.find((row) => row.id === 'coaster')?.speedBps ?? 0,
]);
/** Durée d'un départ, en secondes, et ce que son événement dit de la guerre de course. */
async function course(sailed: { body: { data?: Record<string, unknown> } }) {
  const { voyageId, departedAt, arrivesAt } = sailed.body.data as Record<string, string>;
  const { rows } = await sql<{
    payload: { privateering?: unknown };
  }>`select payload from game.domain_events
    where type = 'VoyageDeparted' and payload->>'voyageId' = ${voyageId}`.execute(owner);
  const seconds = (Date.parse(arrivesAt ?? '') - Date.parse(departedAt ?? '')) / 1000;
  return { seconds, privateering: rows[0]?.payload.privateering };
}

/** Ligue d'Elaia, où Kallistè entre après la déclaration du conflit ; membres posés gardes levées. */
async function league(world: Awaited<ReturnType<typeof newWorld>>) {
  const [leagueId, founding, entry] = [randomUUID(), randomUUID(), randomUUID()];
  await owner.transaction().execute(async (trx) => {
    for (const table of ['decrees', 'leagues', 'league_members'])
      await sql`alter table ${sql.table(`game.${table}`)} disable trigger ${sql.ref(`${table}_guard`)}`.execute(
        trx,
      );
    await sql`alter table game.leagues disable trigger leagues_hegemon_member`.execute(trx);
    await sql`insert into game.decrees (id, world_id, city_id, model, params, office_id, proposed_by, proposed_at,
        voting_closes_at, quorum_bps, status, tallied_at, electorate, votes_for, votes_against, applied_at)
      select d.id, ${world.worldId}, d.city, d.model, d.params, o.id, o.house_id, now() - interval '3 days',
        now() - interval '1 day', 0, 'applied', now() - interval '1 day', 0, 0, 0, now() - interval '1 hour'
      from game.offices o, (values (${founding}::uuid, ${world.elaia}::uuid, 'league_found', '{"name": "Ligue de Délos"}'::jsonb),
        (${entry}::uuid, ${world.kalliste}::uuid, 'league_admit', '{}'::jsonb)) as d (id, city, model, params)
      where o.world_id = ${world.worldId}`.execute(trx);
    await sql`insert into game.leagues (id, world_id, name, hegemon_city_id, founding_decree_id)
      values (${leagueId}, ${world.worldId}, 'Ligue de Délos', ${world.elaia}, ${founding})`.execute(
      trx,
    );
    await sql`insert into game.league_members (league_id, world_id, city_id, entry_decree_id)
      values (${leagueId}, ${world.worldId}, ${world.elaia}, ${founding}),
        (${leagueId}, ${world.worldId}, ${world.kalliste}, ${entry})`.execute(trx);
    for (const table of ['decrees', 'leagues', 'league_members'])
      await sql`alter table ${sql.table(`game.${table}`)} enable trigger ${sql.ref(`${table}_guard`)}`.execute(
        trx,
      );
    await sql`alter table game.leagues enable trigger leagues_hegemon_member`.execute(trx);
  });
}

/** Conflit en cours d'Elaia contre Kallistè, déclaration et conflit posés gardes levées ; rend sa fin. */
async function conflict(
  world: Awaited<ReturnType<typeof newWorld>>,
  kind: string,
  effectBps: number,
) {
  const [decreeId, conflictId] = [randomUUID(), randomUUID()];
  await owner.transaction().execute(async (trx) => {
    await sql`alter table game.decrees disable trigger decrees_guard`.execute(trx);
    await sql`alter table game.conflicts disable trigger conflicts_guard`.execute(trx);
    await sql`insert into game.decrees (id, world_id, city_id, model, params, office_id, proposed_by, proposed_at,
        voting_closes_at, quorum_bps, status, tallied_at, electorate, votes_for, votes_against, applied_at)
      select ${decreeId}, ${world.worldId}, ${world.elaia}, 'conflict_declare',
        ${JSON.stringify({ kind, targetCityId: world.kalliste })}, o.id, o.house_id, now() - interval '3 days',
        now() - interval '1 day', 0, 'applied', now() - interval '1 day', 0, 0, 0, now() - interval '1 hour'
      from game.offices o where o.world_id = ${world.worldId}`.execute(trx);
    await sql`insert into game.conflicts (id, world_id, kind, declaration_decree_id, declaring_city_id, target_city_id,
        effect_bps, start_day, end_day)
      values (${conflictId}, ${world.worldId}, ${kind}, ${decreeId}, ${world.elaia}, ${world.kalliste}, ${effectBps}, 1, 8)`.execute(
      trx,
    );
    await sql`alter table game.decrees enable trigger decrees_guard`.execute(trx);
    await sql`alter table game.conflicts enable trigger conflicts_guard`.execute(trx);
  });
  return {
    conflictId,
    end: () =>
      owner.transaction().execute(async (trx) => {
        await sql`alter table game.conflicts disable trigger conflicts_end_guard`.execute(trx);
        await sql`update game.conflicts set ended_at = now(), ended_day = 8, outcome = 'expired'
          where id = ${conflictId}`.execute(trx);
        await sql`alter table game.conflicts enable trigger conflicts_end_guard`.execute(trx);
      }),
  };
}

/** Un armateur de Kallistè, son caboteur à quai, 100 blés ; ses départs vers Elaia avec 10 blés, au coût vu. */
async function shipowner(world: Awaited<ReturnType<typeof newWorld>>) {
  const player = await world.player(world.kalliste);
  const coaster = TEST_CONFIG.config.ships.classes.find((row) => row.id === 'coaster');
  const ship = await send(player.user, 'ship.acquire', {
    classId: 'coaster',
    expectedCostOboles: coaster?.purchaseCostOboles,
  });
  await give(player.houseId, 'wheat', 100, world.kalliste);
  const shipId = ship.body.data.shipId as string;
  const depart = (expectedCostOboles: number, via = priced) =>
    send(
      player.user,
      'voyage.depart',
      {
        shipId,
        fromCityId: world.kalliste,
        toCityId: world.elaia,
        cargo: [{ goodId: 'wheat', quantity: 10 }],
        expectedCostOboles,
      },
      undefined,
      via,
    );
  /** Trésorerie de la maison, son blé à Kallistè et à Elaia, et les mouvements de stock de ses voyages. */
  const holdings = async () => {
    const { rows } = await sql<{ balance: string; here: string; there: string; moves: string }>`
      select (select balance from game.accounts where house_id = ${player.houseId} and kind = 'house') as balance,
        (select coalesce(sum(quantity), 0) from game.inventories
         where house_id = ${player.houseId} and good_id = 'wheat' and city_id = ${world.kalliste}) as here,
        (select coalesce(sum(quantity), 0) from game.inventories
         where house_id = ${player.houseId} and good_id = 'wheat' and city_id = ${world.elaia}) as there,
        (select coalesce(string_agg(s.kind || ':' || s.quantity || ':' || coalesce(s.to_system, 'stock'), ' ' order by s.id), '')
         from game.stock_ledger s join game.voyages v on v.id = s.voyage_id where v.ship_id = ${shipId}) as moves`.execute(
      owner,
    );
    const [row] = rows;
    return {
      balance: Number(row?.balance),
      here: Number(row?.here),
      there: Number(row?.there),
      moves: row?.moves,
    };
  };
  return { ...player, shipId, depart, holdings };
}

describe('voyage.depart : effets d’un conflit en cours entre les deux cités', () => {
  it('embargo : le droit de port d’Elaia majoré pour une maison de Kallistè, et rien d’autre ; fini, le droit ordinaire', async () => {
    const world = await newWorld();
    const embargo = await conflict(world, 'embargo', 5_000);
    const [first, second] = [await shipowner(world), await shipowner(world)];
    const before = await first.holdings();
    // ⌈12 500 × 1,5⌉ = 18 750 points : ⌈41 × 1,875⌉ = 77 de droit, dont 39 détruites et 38 au trésor d'Elaia ; 107 en tout.
    expect((await first.depart(82)).body.error?.code).toBe('PRICE_CHANGED');
    expect(await first.holdings()).toEqual(before);
    const sailed = await first.depart(107);
    expect(sailed.body.data).toMatchObject({
      provisionsOboles: 30,
      portDuesOboles: 77,
      costOboles: 107,
    });
    // Un embargo n'allonge pas le trajet : ni retard, ni guerre de course dans l'événement.
    expect(await course(sailed)).toEqual({ seconds: CALM, privateering: undefined });
    const lines = await sql<{ key: string | null; city: string | null; amount: string }>`
      select a.system_key as key, a.city_id as city, l.amount from game.ledger_lines l
      join game.ledger_entries e on e.id = l.entry_id join game.accounts a on a.id = l.account_id
      where e.meta->>'voyageId' = ${sailed.body.data.voyageId} and l.amount > 0 order by a.system_key`.execute(
      owner,
    );
    expect(lines.rows).toEqual([
      { key: 'sink_port_dues', city: null, amount: '39' },
      { key: 'sink_voyage_provisions', city: null, amount: '30' },
      { key: null, city: world.elaia, amount: '38' },
    ]);
    // Aucune obole ni aucun bien au-delà : la trésorerie perd le coût vu, la cargaison part en entier vers la mer.
    expect(await first.holdings()).toEqual({
      ...before,
      balance: before.balance - 107,
      here: before.here - 10,
      moves: 'voyage.departure:10:in_transit',
    });
    await embargo.end();
    expect((await second.depart(107)).body.error?.code).toBe('PRICE_CHANGED');
    expect((await second.depart(82)).body.data).toMatchObject({
      portDuesOboles: 52,
      costOboles: 82,
    });
  });

  it('embargo et remise de ligue : Kallistè entrée après la déclaration dans la ligue d’Elaia a les deux', async () => {
    const world = await newWorld();
    await conflict(world, 'embargo', 5_000);
    await league(world);
    const player = await shipowner(world);
    // Le droit majoré de 77 (ci-dessus), moins 25 % : ⌈77 × 0,75⌉ = 58, dont 29 détruites ; 88 en tout.
    expect((await player.depart(107, leagued)).body.error?.code).toBe('PRICE_CHANGED');
    expect((await player.depart(88, leagued)).body.data).toMatchObject({
      portDuesOboles: 58,
      costOboles: 88,
    });
  });

  it('la feuille de départ lit la majoration de l’embargo : le coût annoncé est celui prélevé (#742)', async () => {
    // Le coefficient d'Elaia de la configuration en vigueur en base, que lit la vue, et celui de l'API : ×1.
    const plain = appWithConfig(pricedConfig(30, 41));
    const world = await newWorld();
    const embargo = await conflict(world, 'embargo', 5_000);
    const player = await shipowner(world);
    /** Ce que la feuille lit du port d'Elaia (`city_rates`, au nom du joueur) et le coût qu'elle en annonce. */
    const sheet = () =>
      owner.transaction().execute(async (trx) => {
        await sql`set local role authenticated`.execute(trx);
        const claims = JSON.stringify({ sub: player.user, role: 'authenticated' });
        await sql`select set_config('request.jwt.claims', ${claims}, true)`.execute(trx);
        const { rows } = await sql<{ coefficient: number; embargo: number }>`
          select port_dues_coefficient_bps as coefficient, port_dues_embargo_bps as embargo
          from public.city_rates where city_id = ${world.elaia}`.execute(trx);
        const [row] = rows;
        const cityCoefficientBps = embargoedPortDuesCoefficientBps(
          row?.coefficient ?? -1,
          row?.embargo ?? 0,
        );
        const cost = departureCost({
          provisionsOboles: 30,
          portDuesBaseOboles: 41,
          cityCoefficientBps,
          burnShareBps: 5_000,
        });
        return { embargo: row?.embargo, cost: cost.totalOboles };
      });
    // ⌈41 × 1,5⌉ = 62 de droit, plus 30 de provisions : 92, et non le droit ordinaire (« le prix a changé »).
    expect(await sheet()).toEqual({ embargo: 5_000, cost: 92 });
    expect((await player.depart(71, plain)).body.error?.code).toBe('PRICE_CHANGED');
    expect((await player.depart(92, plain)).body.data).toMatchObject({
      portDuesOboles: 62,
      costOboles: 92,
    });
    await embargo.end();
    expect(await sheet()).toEqual({ embargo: 0, cost: 71 });
  });

  it('blocus : le départ entre les deux camps est refusé, sans rien payer ni charger ; fini, le navire part', async () => {
    const world = await newWorld();
    const blockade = await conflict(world, 'blockade', 0);
    const player = await shipowner(world);
    const before = await player.holdings();
    expect((await player.depart(82)).body.error?.code).toBe('ROUTE_BLOCKADED');
    expect(await player.holdings()).toEqual(before);
    await blockade.end();
    expect((await player.depart(82)).body.data).toMatchObject({ costOboles: 82 });
  });

  it('guerre de course : le trajet s’allonge comme par une tempête, au même coût et au même risque ; tout est déchargé', async () => {
    const world = await newWorld();
    const { conflictId } = await conflict(world, 'privateering', 4_000);
    const player = await shipowner(world);
    const before = await player.holdings();
    const sailed = await player.depart(82);
    expect(sailed.body.data).toMatchObject({ costOboles: 82 });
    const raided = Math.ceil((CALM * 14_000) / 10_000);
    expect(await course(sailed)).toEqual({
      seconds: raided,
      privateering: { conflictId, delaySeconds: raided - CALM },
    });
    // Sur une route à risque, le risque est celui du temps calme (3 %), jamais celui d'une tempête (15 %).
    const other = await shipowner(world);
    expect((await other.depart(82, risky)).body.data).toMatchObject({ lossRiskBps: 300 });
    // Le voyage échoit au tick en cours : l'étape d'arrivée décharge toute la cargaison à Elaia.
    const tick = tickStart(tickIndexAt(new Date(), tickMinutes), tickMinutes);
    await owner.transaction().execute(async (trx) => {
      await sql`alter table game.voyages disable trigger voyages_guard, disable trigger voyages_settled`.execute(
        trx,
      );
      await sql`update game.voyages set departed_at = ${tick}::timestamptz - interval '4 hours', arrives_at = ${tick}
        where id = ${sailed.body.data.voyageId}`.execute(trx);
      await sql`alter table game.voyages enable trigger voyages_guard, enable trigger voyages_settled`.execute(
        trx,
      );
    });
    await db.transaction().execute((trx) =>
      voyageArrivals.run({
        trx,
        worldId: world.worldId,
        index: tickIndexAt(tick, tickMinutes),
        scheduledAt: tick,
        config: TEST_CONFIG.config,
        rng: createRng('0'),
        dailyClose: false,
        seasonSwitch: false,
        catchUp: false,
      }),
    );
    expect(await player.holdings()).toEqual({
      balance: before.balance - 82,
      here: before.here - 10,
      there: 10,
      moves: 'voyage.departure:10:in_transit voyage.arrival:10:stock',
    });
  });
});
