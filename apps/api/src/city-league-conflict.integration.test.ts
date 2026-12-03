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

// Contribution du trésor d'une ligue à un conflit, à la proposition (6.5, #1230), contre Supabase local. Ligues, trésor
// et conflits sont posés gardes levées ; la clôture refait chaque contrôle au règlement.
afterAll(() => Promise.all([db.destroy(), owner.destroy()]));
const BOUNDS = { minOboles: 100, maxOboles: 10_000 };
const open = appWithConfig((config) => ({
  ...config,
  decrees: {
    ...DECREES,
    maxOpenPerCity: 100,
    models: { ...DECREES.models, league_conflict_contribution: BOUNDS },
  },
}));
const closed = appWithConfig((config) => ({
  ...config,
  decrees: { ...DECREES, models: { ...DECREES.models, league_conflict_contribution: undefined } },
}));
const engage = (leagueId: string, conflictId: string, amountOboles: number) => ({
  model: 'league_conflict_contribution',
  params: { leagueId, conflictId, amountOboles },
});
type World = Awaited<ReturnType<typeof newWorld>>;

/** Gardes levées le temps d'une transaction du propriétaire. */
const unguarded = (triggers: [string, string][], body: (trx: typeof owner) => Promise<unknown>) =>
  owner.transaction().execute(async (trx) => {
    for (const [table, trigger] of triggers)
      await sql`alter table ${sql.table(table)} disable trigger ${sql.ref(trigger)}`.execute(trx);
    await body(trx);
    // Les contrôles reportés passent avant de rétablir les gardes : une table aux événements en attente ne s'altère pas.
    await sql`set constraints all immediate`.execute(trx);
    for (const [table, trigger] of triggers)
      await sql`alter table ${sql.table(table)} enable trigger ${sql.ref(trigger)}`.execute(trx);
  });

/** Ligue fondée par `cityId`, dont elle est l'hégémon, et son trésor crédité de `oboles` depuis un robinet. */
async function league(world: World, cityId: string, oboles: number) {
  const [leagueId, founding] = [randomUUID(), randomUUID()];
  const guards: [string, string][] = [
    ['game.decrees', 'decrees_guard'],
    ['game.leagues', 'leagues_guard'],
    ['game.league_members', 'league_members_guard'],
    ['game.ledger_lines', 'ledger_lines_league_treasury'],
  ];
  await unguarded(guards, async (trx) => {
    await sql`insert into game.decrees (id, world_id, city_id, model, params, office_id, proposed_by, proposed_at,
        voting_closes_at, quorum_bps, status, tallied_at, electorate, votes_for, votes_against, applied_at)
      select ${founding}, ${world.worldId}, ${cityId}, 'league_found', '{"name": "Ligue"}', o.id, o.house_id,
        now() - interval '3 days', now() - interval '1 day', 0, 'applied', now() - interval '1 day', 0, 0, 0, now()
      from game.offices o where o.world_id = ${world.worldId}`.execute(trx);
    await sql`insert into game.leagues (id, world_id, name, hegemon_city_id, founding_decree_id)
      values (${leagueId}, ${world.worldId}, ${`Ligue ${leagueId.slice(0, 6).replace(/\d/g, (digit) => 'abcdefghij'[Number(digit)] ?? 'a')}`}, ${cityId}, ${founding})`.execute(
      trx,
    );
    await sql`insert into game.league_members (league_id, world_id, city_id, entry_decree_id)
      values (${leagueId}, ${world.worldId}, ${cityId}, ${founding})`.execute(trx);
    await sql`set constraints game.leagues_hegemon_member, game.league_members_hegemon_member immediate`.execute(
      trx,
    );
    await sql`with e as (insert into game.ledger_entries (world_id, kind) values (${world.worldId}, 'test.fund') returning id)
      insert into game.ledger_lines (entry_id, account_id, amount)
      select e.id, a.id, case when a.league_id is null then -${oboles}::bigint else ${oboles}::bigint end
      from e, game.accounts a where a.world_id = ${world.worldId}
        and (a.system_key = 'faucet_npc_purchases' or a.league_id = ${leagueId})`.execute(trx);
  });
  return leagueId;
}

/** Conflit en cours de `declarer` contre `target`, aux ligues données ; les camps suivent les ligues du moment. */
async function conflict(
  world: World,
  declarer: string,
  target: string,
  leagues: { declaring?: string; target?: string } = {},
) {
  const [decreeId, conflictId] = [randomUUID(), randomUUID()];
  const guards: [string, string][] = [
    ['game.decrees', 'decrees_guard'],
    ['game.conflicts', 'conflicts_guard'],
  ];
  await unguarded(guards, async (trx) => {
    await sql`insert into game.decrees (id, world_id, city_id, model, params, office_id, proposed_by, proposed_at,
        voting_closes_at, quorum_bps, status, tallied_at, electorate, votes_for, votes_against, applied_at)
      select ${decreeId}, ${world.worldId}, ${declarer}, 'conflict_declare', '{}', o.id, o.house_id,
        now() - interval '3 days', now() - interval '1 day', 0, 'applied', now() - interval '1 day', 0, 0, 0, now()
      from game.offices o where o.world_id = ${world.worldId}`.execute(trx);
    await sql`insert into game.conflicts (id, world_id, kind, declaration_decree_id, declaring_city_id, declaring_league_id,
        target_city_id, target_league_id, effect_bps, start_day, end_day)
      values (${conflictId}, ${world.worldId}, 'embargo', ${decreeId}, ${declarer}, ${leagues.declaring ?? null},
        ${target}, ${leagues.target ?? null}, 5000, 1, 8)`.execute(trx);
  });
  return conflictId;
}

async function thirdCity(world: World) {
  const cityId = randomUUID();
  await sql`insert into game.cities (id, world_id, slug, name) values (${cityId}, ${world.worldId}, 'halos', 'H')`.execute(
    owner,
  );
  return cityId;
}

describe('city.proposeDecree : contribution du trésor de ligue à un conflit (#1230)', () => {
  it('fermée, elle ne se propose pas ; ouverte, dans ses bornes et dans le trésor, une fois même rejouée', async () => {
    const world = await newWorld();
    const leagueId = await league(world, world.kalliste, 5_000);
    const conflictId = await conflict(world, world.kalliste, world.elaia, { declaring: leagueId });
    const say = async (decree: unknown, on = open) =>
      code(await propose(world.alice.user, decree, undefined, on));
    expect(await say(engage(leagueId, conflictId, 600), closed)).toBe('DECREE_MODEL_CLOSED');
    expect(await say(engage(leagueId, conflictId, 99))).toBe('DECREE_PARAMS_OUT_OF_BOUNDS');
    // Tout le trésor, pas une obole de plus.
    expect(await say(engage(leagueId, conflictId, 5_001))).toBe('LEAGUE_TREASURY_SHORT');
    const key = randomUUID();
    const decree = engage(leagueId.toUpperCase(), conflictId.toUpperCase(), 5_000);
    const proposed = await propose(world.alice.user, decree, key, open);
    expect(proposed.body.data).toMatchObject({
      model: 'league_conflict_contribution',
      cityId: world.kalliste,
    });
    expect((await propose(world.alice.user, decree, key, open)).body).toEqual(proposed.body);
    const { rows } = await sql<{ params: unknown; status: string }>`
      select params, status from game.decrees where id = ${proposed.body.data.decreeId as string}`.execute(
      db,
    );
    expect(rows).toEqual([
      { params: { leagueId, conflictId, amountOboles: 5_000 }, status: 'proposed' },
    ]);
    // Aucune obole ne bouge à la proposition.
    const vault = await sql<{ balance: string }>`
      select balance from game.league_vaults() where league_id = ${leagueId}`.execute(db);
    expect(vault.rows.map((row) => Number(row.balance))).toEqual([5_000]);
  });

  it('refus : ligue inconnue ou d’une autre cité, conflit inconnu ou fini, ligue hors du conflit, hégémon hors du camp', async () => {
    const world = await newWorld();
    const halos = await thirdCity(world);
    const mine = await league(world, world.kalliste, 1_000);
    const theirs = await league(world, world.elaia, 1_000);
    const declared = await conflict(world, world.kalliste, world.elaia, {
      declaring: mine,
      target: theirs,
    });
    const say = async (leagueId: string, conflictId: string, amountOboles = 600) =>
      code(
        await propose(
          world.alice.user,
          engage(leagueId, conflictId, amountOboles),
          undefined,
          open,
        ),
      );
    expect(await say(randomUUID(), declared)).toBe('LEAGUE_NOT_FOUND');
    expect(await say(theirs, declared)).toBe('NOT_HEGEMON');
    expect(await say(mine, randomUUID())).toBe('CONFLICT_NOT_FOUND');
    // Un conflit entre deux autres cités, où la ligue n'est pas entrée.
    expect(await say(mine, await conflict(world, world.elaia, halos, { declaring: theirs }))).toBe(
      'NOT_IN_CONFLICT',
    );
    // La ligue est entrée au conflit, mais sa cité hégémon n'est dans aucun camp (entrée dans la ligue depuis).
    expect(await say(mine, await conflict(world, halos, world.elaia, { declaring: mine }))).toBe(
      'NOT_IN_CONFLICT',
    );
    expect(await say(mine, declared)).toBe('ok');
    // Ligue visée : elle contribue aussi, dans le camp de la cible.
    expect(await say(mine, await conflict(world, halos, world.kalliste, { target: mine }))).toBe(
      'ok',
    );
    await unguarded([['game.conflicts', 'conflicts_end_guard']], (trx) =>
      sql`update game.conflicts set ended_at = now(), ended_day = 8, outcome = 'expired'
        where id = ${declared}`.execute(trx),
    );
    expect(await say(mine, declared)).toBe('CONFLICT_NOT_FOUND');
  });
});
