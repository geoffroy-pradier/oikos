import { randomUUID } from 'node:crypto';
import type { GameConfig } from '@oikos/config';
import { sql } from 'kysely';
import { newWorld, rows } from './city-decree.integration-fixtures';
import { TEST_CONFIG } from './test-config';
import { appWithConfig, give, owner, send } from './voyage.integration-fixtures';

/**
 * Jeux d'essai des tests d'intégration des contributions aux conflits (6.5, #742), contre Supabase local : chaque scène a
 * son monde, Kallistè et Elaia, et Kallistè en conflit avec Elaia (déclaration et conflit posés gardes levées) ; Alice,
 * citoyenne de Kallistè, a 40 blés, 5 huiles et une galère à quai.
 */
export const WHEAT =
  TEST_CONFIG.config.goods.find((good) => good.id === 'wheat')?.referencePriceOboles ?? 0;
/** Blé accepté comme vivre ; une galère sans cargaison de 100 oboles, transport gratuit. */
export const open = (config: GameConfig): GameConfig => ({
  ...config,
  conflicts: { supplyGoodIds: ['wheat'], tributeShareBps: 1000, honorGain: 3 },
  ships: {
    ...config.ships,
    // La configuration initiale porte déjà une galère d'escorte (#764) : elle est remplacée, jamais doublée.
    classes: [
      ...config.ships.classes.filter((row) => row.id !== 'galley'),
      {
        ...config.ships.classes.find((row) => row.id === 'galley'),
        id: 'galley',
        capacityUnits: 0,
        speedBps: 8_000,
        purchaseCostOboles: 100,
        dailyUpkeepOboles: 0,
      },
    ],
    routes: config.ships.routes.map((route) => ({
      ...route,
      provisionsOboles: { ...route.provisionsOboles, galley: 0 },
    })),
    portDues: {
      ...config.ships.portDues,
      byClassOboles: { ...config.ships.portDues.byClassOboles, galley: 0 },
    },
  },
});
export const app = appWithConfig(open);

export async function scene() {
  const world = await newWorld();
  const [decreeId, conflictId] = [randomUUID(), randomUUID()];
  await owner.transaction().execute(async (trx) => {
    await sql`alter table game.decrees disable trigger decrees_guard`.execute(trx);
    await sql`alter table game.conflicts disable trigger conflicts_guard`.execute(trx);
    await sql`insert into game.decrees (id, world_id, city_id, model, params, office_id, proposed_by, proposed_at,
        voting_closes_at, quorum_bps, status, tallied_at, electorate, votes_for, votes_against, applied_at)
      select ${decreeId}, ${world.worldId}, ${world.kalliste}, 'conflict_declare',
        ${JSON.stringify({ kind: 'embargo', targetCityId: world.elaia })}, o.id, o.house_id, now() - interval '3 days',
        now() - interval '1 day', 0, 'applied', now() - interval '1 day', 0, 0, 0, now() - interval '1 hour'
      from game.offices o where o.world_id = ${world.worldId}`.execute(trx);
    await sql`insert into game.conflicts (id, world_id, kind, declaration_decree_id, declaring_city_id, target_city_id,
        effect_bps, start_day, end_day)
      values (${conflictId}, ${world.worldId}, 'embargo', ${decreeId}, ${world.kalliste}, ${world.elaia}, 0, 1, 8)`.execute(
      trx,
    );
    await sql`alter table game.decrees enable trigger decrees_guard`.execute(trx);
    await sql`alter table game.conflicts enable trigger conflicts_guard`.execute(trx);
  });
  const { alice } = world;
  await give(alice.houseId, 'wheat', 40, world.kalliste);
  await give(alice.houseId, 'olive_oil', 5, world.kalliste);
  const buy = async (user: string, classId = 'galley') => {
    const price = open(TEST_CONFIG.config).ships.classes.find((row) => row.id === classId);
    const expectedCostOboles = price?.purchaseCostOboles;
    const bought = await send(
      user,
      'ship.acquire',
      { classId, expectedCostOboles },
      undefined,
      app,
    );
    return bought.body.data?.shipId as string;
  };
  const galley = await buy(alice.user);
  /** Trésorerie et blé d'Alice, puits des contributions, contributions et galères engagées du conflit. */
  const state = async () => {
    type State = Record<'balance' | 'wheat' | 'sink' | 'contributions' | 'galleys', number>;
    const [row] = await rows(sql<Record<keyof State, string>>`select
        (select balance from game.accounts where house_id = ${alice.houseId} and kind = 'house') as balance,
        (select quantity from game.inventories where house_id = ${alice.houseId} and good_id = 'wheat') as wheat,
        (select balance from game.accounts where world_id = ${world.worldId} and system_key = 'sink_conflict_contributions') as sink,
        (select count(*) from game.conflict_contributions where conflict_id = ${conflictId}) as contributions,
        (select count(*) from game.conflict_galleys where conflict_id = ${conflictId}) as galleys`);
    if (!row) throw new Error('no state');
    return Object.fromEntries(
      Object.entries(row).map(([key, value]) => [key, Number(value)]),
    ) as State;
  };
  const end = () =>
    owner.transaction().execute(async (trx) => {
      await sql`alter table game.conflicts disable trigger conflicts_end_guard`.execute(trx);
      await sql`update game.conflicts set ended_at = now(), ended_day = 8, outcome = 'expired' where id = ${conflictId}`.execute(
        trx,
      );
      await sql`alter table game.conflicts enable trigger conflicts_end_guard`.execute(trx);
    });
  const sail = (shipId: string, escortShipIds: string[] = []) =>
    send(
      alice.user,
      'voyage.depart',
      {
        shipId,
        fromCityId: world.kalliste,
        toCityId: world.elaia,
        cargo: [],
        expectedCostOboles: 0,
        ...(escortShipIds.length > 0 && { escortShipIds }),
      },
      undefined,
      app,
    );
  /** Engage la galère dans le conflit, comme une contribution, posée par le propriétaire sous les gardes de la base. */
  const engage = (shipId: string) =>
    owner.transaction().execute(async (trx) => {
      const [made] = (
        await sql<{
          id: string;
        }>`insert into game.conflict_contributions (world_id, conflict_id, house_id, city_id, side,
            oboles, galleys_oboles)
          values (${world.worldId}, ${conflictId}, ${alice.houseId}, ${world.kalliste}, 'declarer', 0, 100) returning id`.execute(
          trx,
        )
      ).rows;
      await sql`insert into game.conflict_galleys (conflict_id, ship_id, world_id, house_id, contribution_id, class_id,
          value_oboles) values (${conflictId}, ${shipId}, ${world.worldId}, ${alice.houseId}, ${made?.id}, 'galley', 100)`.execute(
        trx,
      );
    });
  return { world, conflictId, alice, galley, buy, state, end, sail, engage };
}
