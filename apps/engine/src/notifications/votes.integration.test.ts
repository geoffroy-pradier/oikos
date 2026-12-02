import { randomUUID } from 'node:crypto';
import { createConfigLoader } from '@oikos/config';
import { sql } from 'kysely';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { db, newLeague, owner } from '../steps/hegemon.integration-fixtures';
import { fillNotifications } from './fill';

// Votes ouverts (#759), contre Supabase local : chaque test a son monde et part d'un curseur placé juste avant ses
// événements.
afterAll(() => Promise.all([db.destroy(), owner.destroy()]));
beforeEach(async () => {
  await sql`update game.event_cursors set seq = (select coalesce(max(seq), 0) from game.domain_events),
    stuck_since = null where consumer = 'notifications'`.execute(owner);
});
const fill = () => fillNotifications(db, { now: new Date(), config: createConfigLoader(db) });
const emit = (type: string, payload: object) =>
  sql`insert into game.domain_events (type, payload) values (${type}, ${JSON.stringify(payload)})`.execute(
    owner,
  );
/** Notifications de ces comptes, `compte:variables`, dans l'ordre des comptes puis des événements. */
async function notified(users: string[]) {
  const { rows } = await sql<{
    line: string;
  }>`select array_position(${users}::uuid[], n.user_id) - 1 || ':'
      || (n.params ->> 'kind') || '@' || (n.params ->> 'city') as line
    from game.notifications n join game.domain_events e on e.id = n.event_id
    where n.type = 'vote_opened' and n.user_id = any(${users}::uuid[])
    order by array_position(${users}::uuid[], n.user_id), e.seq`.execute(owner);
  return rows.map((row) => row.line);
}

/** Une cité ; Alice et Bob y sont citoyens, Carole métèque ; une maison PNJ (jamais citoyenne) y est. */
async function city() {
  const [worldId, cityId] = [randomUUID(), randomUUID()];
  const users = [randomUUID(), randomUUID(), randomUUID()];
  const houses = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  await owner.transaction().execute(async (trx) => {
    await sql`insert into game.worlds (id, slug, name) values (${worldId}, ${`v-${worldId.slice(0, 12)}`}, 'Test')`.execute(
      trx,
    );
    await sql`insert into game.cities (id, world_id, slug, name) values (${cityId}, ${worldId}, 'elaia', 'E')`.execute(
      trx,
    );
    await sql`insert into auth.users (id, email) select u, u || '@example.test' from unnest(${users}::uuid[]) u`.execute(
      trx,
    );
    await sql`insert into game.houses (id, world_id, user_id, name, blazon, kind)
      select h, ${worldId}, u, 'Maison ' || chr(96 + n::int), '{}', case when u is null then 'npc' else 'player' end
      from unnest(${houses}::uuid[], ${[...users, null]}::uuid[]) with ordinality v (h, u, n)`.execute(
      trx,
    );
    await sql`insert into game.citizenships (house_id, city_id) select h, ${cityId} from unnest(${houses.slice(0, 3)}::uuid[]) h`.execute(
      trx,
    );
    await sql`update game.citizenships set status = 'citizen'
      where house_id = any(${[houses[0], houses[1]]}::uuid[])`.execute(trx);
  });
  return { worldId, cityId, users, houses };
}

describe('votes ouverts (#759)', () => {
  it('décret, ostracisme et élection de l’archonte notifient les citoyens de joueur, sauf qui propose', async () => {
    const c = await city();
    await emit('DecreeProposed', {
      decreeId: randomUUID(),
      cityId: c.cityId,
      houseId: c.houses[0],
      decree: { model: 'public_works', params: { amountOboles: 100 } },
      votingClosesAt: '2026-12-05T03:00:00.000Z',
    });
    await emit('OstracismOpened', {
      ostracismId: randomUUID(),
      decreeId: randomUUID(),
      cityId: c.cityId,
      votingClosesAt: '2026-12-05T03:00:00.000Z',
      quorumBps: 2_000,
      ostracismDays: 30,
    });
    await emit('ElectionVotingOpened', {
      office: 'archon',
      electionId: randomUUID(),
      cityId: c.cityId,
      votingClosesAt: '2026-12-05T03:00:00.000Z',
    });
    expect(await fill()).toMatchObject({ read: 3, created: 5, invalid: 0 });
    expect(await notified(c.users)).toEqual([
      '0:ostracism@elaia',
      '0:election@elaia',
      '1:decree@elaia',
      '1:ostracism@elaia',
      '1:election@elaia',
    ]);
  });

  it('l’élection de l’hégémon notifie l’archonte en charge de chaque cité membre, et lui seul', async () => {
    const league = await newLeague(3);
    const { rows } = await sql<{ user_id: string }>`select user_id from game.houses
      where world_id = ${league.worldId}`.execute(owner);
    const archon = rows[0]?.user_id ?? '';
    await emit('ElectionVotingOpened', {
      office: 'hegemon',
      electionId: league.electionId,
      leagueId: league.leagueId,
      votingClosesAt: '2026-12-05T03:00:00.000Z',
    });
    expect(await fill()).toMatchObject({ created: 1 });
    expect(await notified([archon])).toEqual(['0:hegemon@c0']);
    // Sa cité sortie de la ligue, l'archonte n'est plus prévenu d'une élection nouvelle.
    await sql`alter table game.league_members disable trigger league_members_guard,
        disable trigger league_members_hegemon_member`.execute(owner);
    await sql`update game.league_members set left_at = now(), exit_reason = 'left', exit_decree_id = entry_decree_id
      where city_id = ${league.cities[0]}`.execute(owner);
    await sql`alter table game.league_members enable trigger league_members_guard,
        enable trigger league_members_hegemon_member`.execute(owner);
    await emit('ElectionVotingOpened', {
      office: 'hegemon',
      electionId: randomUUID(),
      leagueId: league.leagueId,
      votingClosesAt: '2026-12-06T03:00:00.000Z',
    });
    expect(await fill()).toMatchObject({ read: 1, created: 0 });
  });
});
