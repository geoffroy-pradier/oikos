import { randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import { afterAll, describe, expect, it } from 'vitest';
import {
  appWithConfig,
  code,
  db,
  DECREES,
  newWorld,
  owner,
  propose,
} from './city-decree.integration-fixtures';

// Décrets de conflit à la proposition (6.5, #741), contre Supabase local. Les conflits sont posés gardes levées ; la
// clôture refait chaque contrôle au règlement.
afterAll(() => Promise.all([db.destroy(), owner.destroy()]));
const open = appWithConfig((config) => ({
  ...config,
  decrees: {
    ...DECREES,
    maxOpenPerCity: 100,
    models: {
      ...DECREES.models,
      conflict_declare: {
        kinds: ['embargo', 'privateering'],
        days: 7,
        embargoSurchargeBps: 5_000,
        privateeringDelayBps: 5_000,
      },
      conflict_peace: {},
    },
  },
}));
/** Les modèles des conflits retirés : fermés, comme dans une version qui ne les règle pas (ouverts au départ depuis #765). */
const closed = appWithConfig((config) => ({
  ...config,
  decrees: {
    ...DECREES,
    models: { ...DECREES.models, conflict_declare: undefined, conflict_peace: undefined },
  },
}));
const declare = (kind: string, target: object) => ({
  model: 'conflict_declare',
  params: { kind, ...target },
});
const peace = (conflictId: string) => ({ model: 'conflict_peace', params: { conflictId } });

/** Troisième cité du monde, et un conflit en cours de `declarer` contre `target`, posés gardes levées. */
async function pose(world: Awaited<ReturnType<typeof newWorld>>, declarer: string, target: string) {
  const [decreeId, conflictId] = [randomUUID(), randomUUID()];
  await owner.transaction().execute(async (trx) => {
    await sql`alter table game.decrees disable trigger decrees_guard`.execute(trx);
    await sql`alter table game.conflicts disable trigger conflicts_guard`.execute(trx);
    await sql`insert into game.decrees (id, world_id, city_id, model, params, office_id, proposed_by, proposed_at,
        voting_closes_at, quorum_bps, status, tallied_at, electorate, votes_for, votes_against, applied_at)
      select ${decreeId}, ${world.worldId}, ${declarer}, 'conflict_declare', '{}', o.id, o.house_id,
        now() - interval '3 days', now() - interval '1 day', 0, 'applied', now() - interval '1 day', 0, 0, 0, now()
      from game.offices o where o.world_id = ${world.worldId}`.execute(trx);
    await sql`insert into game.conflicts (id, world_id, kind, declaration_decree_id, declaring_city_id, target_city_id,
        effect_bps, start_day, end_day)
      values (${conflictId}, ${world.worldId}, 'embargo', ${decreeId}, ${declarer}, ${target}, 5000, 1, 8)`.execute(
      trx,
    );
    await sql`alter table game.decrees enable trigger decrees_guard`.execute(trx);
    await sql`alter table game.conflicts enable trigger conflicts_guard`.execute(trx);
  });
  return conflictId;
}
/** Fin d'un conflit, posée garde levée. */
const end = (conflictId: string) =>
  owner.transaction().execute(async (trx) => {
    await sql`alter table game.conflicts disable trigger conflicts_end_guard`.execute(trx);
    await sql`update game.conflicts set ended_at = now(), ended_day = 8, outcome = 'expired'
      where id = ${conflictId}`.execute(trx);
    await sql`alter table game.conflicts enable trigger conflicts_end_guard`.execute(trx);
  });
async function thirdCity(world: Awaited<ReturnType<typeof newWorld>>) {
  const cityId = randomUUID();
  await sql`insert into game.cities (id, world_id, slug, name) values (${cityId}, ${world.worldId}, 'halos', 'H')`.execute(
    owner,
  );
  return cityId;
}

describe('city.proposeDecree : décrets de conflit', () => {
  it('fermés, ils ne se proposent pas ; ouverts, un genre fermé est hors des bornes, une cible une cité ou une ligue', async () => {
    const world = await newWorld();
    const embargo = declare('embargo', { targetCityId: world.elaia });
    expect(code(await propose(world.alice.user, embargo, undefined, closed))).toBe(
      'DECREE_MODEL_CLOSED',
    );
    expect(code(await propose(world.alice.user, peace(randomUUID()), undefined, closed))).toBe(
      'DECREE_MODEL_CLOSED',
    );
    const blockade = declare('blockade', { targetCityId: world.elaia });
    expect(code(await propose(world.alice.user, blockade, undefined, open))).toBe(
      'DECREE_PARAMS_OUT_OF_BOUNDS',
    );
    const both = declare('embargo', { targetCityId: world.elaia, targetLeagueId: randomUUID() });
    expect(code(await propose(world.alice.user, both, undefined, open))).toBe('VALIDATION_FAILED');
    const key = randomUUID();
    const proposed = await propose(world.alice.user, embargo, key, open);
    expect(proposed.body.data).toMatchObject({ model: 'conflict_declare', cityId: world.kalliste });
    expect((await propose(world.alice.user, embargo, key, open)).body).toEqual(proposed.body);
  });

  it('déclaration : ni à elle-même, ni à une cible inconnue, ni entre camps déjà opposés', async () => {
    const world = await newWorld();
    const halos = await thirdCity(world);
    const refusal = async (target: object, kind = 'embargo') =>
      code(await propose(world.alice.user, declare(kind, target), undefined, open));
    expect(await refusal({ targetCityId: world.kalliste })).toBe('SAME_CAMP');
    expect(await refusal({ targetCityId: randomUUID() })).toBe('CONFLICT_TARGET_NOT_FOUND');
    expect(await refusal({ targetLeagueId: randomUUID() })).toBe('CONFLICT_TARGET_NOT_FOUND');
    await pose(world, world.elaia, world.kalliste);
    expect(await refusal({ targetCityId: world.elaia }, 'privateering')).toBe(
      'ALREADY_IN_CONFLICT',
    );
    expect(await refusal({ targetCityId: halos })).toBe('ok');
  });

  it('paix : dans un conflit en cours, ni fini ni inconnu, dont la cité est d’un camp', async () => {
    const world = await newWorld();
    const halos = await thirdCity(world);
    const refusal = async (conflictId: string) =>
      code(await propose(world.alice.user, peace(conflictId), undefined, open));
    expect(await refusal(randomUUID())).toBe('CONFLICT_NOT_FOUND');
    expect(await refusal(await pose(world, world.elaia, halos))).toBe('NOT_IN_CONFLICT');
    // Un conflit fini de Kallistè ne reçoit plus de paix.
    const ended = await pose(world, world.kalliste, halos);
    expect(await refusal(ended)).toBe('ok');
    await end(ended);
    expect(await refusal(ended)).toBe('CONFLICT_NOT_FOUND');
    expect(await refusal((await pose(world, world.elaia, world.kalliste)).toUpperCase())).toBe(
      'ok',
    );
  });
});
