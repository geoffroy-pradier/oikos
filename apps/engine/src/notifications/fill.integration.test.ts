import { randomUUID } from 'node:crypto';
import {
  createConfigLoader,
  ensureInitialConfig,
  INITIAL_CONFIG,
  type GameConfig,
  type LoadedConfig,
} from '@oikos/config';
import { createDb, serviceRoleUrl } from '@oikos/db';
import { sql } from 'kysely';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { fillNotifications } from './fill';

// File des notifications (#759), contre Supabase local : chaque test a son monde, pose ses événements comme le ferait
// une commande ou la clôture, et part d'un curseur placé juste avant eux.
const DATABASE_URL =
  process.env['DATABASE_URL'] ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const db = createDb(serviceRoleUrl(DATABASE_URL));
const owner = createDb(DATABASE_URL);
let base: LoadedConfig;
beforeAll(async () => {
  await ensureInitialConfig(db, INITIAL_CONFIG);
  base = await createConfigLoader(db).at(new Date());
});
afterAll(() => Promise.all([db.destroy(), owner.destroy()]));
beforeEach(async () => {
  await sql`update game.event_cursors set seq = (select coalesce(max(seq), 0) from game.domain_events),
    stuck_since = null where consumer = 'notifications'`.execute(owner);
});

const config = (notifications: Partial<GameConfig['notifications']> = {}) => ({
  at: async () => ({
    ...base,
    config: { ...base.config, notifications: { ...base.config.notifications, ...notifications } },
  }),
});
const fill = (now = new Date(), notifications: Partial<GameConfig['notifications']> = {}) =>
  fillNotifications(db, { now, config: config(notifications) });

/** Un monde à deux cités, une maison de joueur (Alice) et une maison PNJ. */
async function newWorld() {
  const [worldId, kalliste, elaia, house, npc, alice] = [0, 1, 2, 3, 4, 5].map(() =>
    randomUUID(),
  ) as [string, string, string, string, string, string];
  await owner.transaction().execute(async (trx) => {
    await sql`insert into game.worlds (id, slug, name) values (${worldId}, ${`f-${worldId.slice(0, 12)}`}, 'Test')`.execute(
      trx,
    );
    await sql`insert into game.cities (id, world_id, slug, name) values (${kalliste}, ${worldId}, 'kalliste', 'K'),
      (${elaia}, ${worldId}, 'elaia', 'E')`.execute(trx);
    await sql`insert into auth.users (id, email) values (${alice}, ${`${alice}@example.test`})`.execute(
      trx,
    );
    await sql`insert into game.houses (id, world_id, user_id, name, blazon) values (${house}, ${worldId}, ${alice},
      'Alcméonides', '{}')`.execute(trx);
    await sql`insert into game.houses (id, world_id, user_id, name, blazon, kind) values (${npc}, ${worldId}, null,
      'Maison des Pnyx', '{}', 'npc')`.execute(trx);
  });
  return { worldId, kalliste, elaia, house, npc, alice };
}

/** Inscrit un événement, validé, comme le fait une commande ; rend son identifiant. */
const emit = async (type: string, payload: object, executor = owner) =>
  (
    await sql<{ id: string }>`insert into game.domain_events (type, payload)
      values (${type}, ${JSON.stringify(payload)}) returning id`.execute(executor)
  ).rows[0]?.id ?? '';

/** Notifications d'un compte : `type params`, dans l'ordre des événements. */
async function notified(userId: string) {
  const { rows } = await sql<{ line: string }>`select n.type || ' ' || n.params::text as line
    from game.notifications n join game.domain_events e on e.id = n.event_id
    where n.user_id = ${userId} order by e.seq`.execute(owner);
  return rows.map((row) => row.line);
}

const cursor = async () =>
  (
    await sql<{ seq: string; stuck: boolean }>`select seq, stuck_since is not null as stuck
      from game.event_cursors where consumer = 'notifications'`.execute(owner)
  ).rows[0];
const lastSeq = async () =>
  (await sql<{ seq: string }>`select max(seq)::text as seq from game.domain_events`.execute(owner))
    .rows[0]?.seq;

const arrival = (w: Awaited<ReturnType<typeof newWorld>>, houseId: string) => ({
  voyageId: randomUUID(),
  shipId: randomUUID(),
  houseId,
  fromCityId: w.kalliste,
  toCityId: w.elaia,
  arrivesAt: '2026-12-01T10:00:00.000Z',
  arrivedAt: '2026-12-01T10:10:00.000Z',
  cargo: [],
});

describe('file des notifications (#759)', () => {
  it('un navire arrivé notifie le compte de sa maison ; une maison PNJ, un autre événement ou une charge illisible, rien', async () => {
    const w = await newWorld();
    await emit('VoyageArrived', arrival(w, w.house));
    await emit('VoyageArrived', arrival(w, w.npc));
    await emit('HouseRenamed', {
      houseId: w.house,
      previousName: 'Alcméonides',
      name: 'Philaïdes',
    });
    // Une charge qui ne suit pas son schéma est écartée, sans notification ni erreur.
    await emit('VoyageArrived', { ...arrival(w, w.house), toCityId: w.kalliste });
    const summary = await fill();
    expect(summary).toMatchObject({ read: 4, created: 1, invalid: 1, stuck: false });
    expect(summary.cursor).toBe(await lastSeq());
    // Rien ne nomme la maison ni un autre joueur : la liste n'en dit pas plus que les textes.
    expect(await notified(w.alice)).toEqual(['ship_arrived {"city": "elaia"}']);
  });

  it('rejoué, un événement ne notifie pas deux fois le même compte', async () => {
    const w = await newWorld();
    const before = await lastSeq();
    await emit('VoyageArrived', arrival(w, w.house));
    expect(await fill()).toMatchObject({ created: 1 });
    await sql`update game.event_cursors set seq = ${before} where consumer = 'notifications'`.execute(
      owner,
    );
    expect(await fill()).toMatchObject({ read: 1, created: 0 });
    expect(await notified(w.alice)).toHaveLength(1);
  });

  it('deux passages concurrents ne notifient qu’une fois', async () => {
    const w = await newWorld();
    for (let index = 0; index < 5; index += 1) await emit('VoyageArrived', arrival(w, w.house));
    const [first, second] = await Promise.all([fill(), fill()]);
    expect((first?.created ?? 0) + (second?.created ?? 0)).toBe(5);
    expect(await notified(w.alice)).toHaveLength(5);
    expect((await cursor())?.seq).toBe(await lastSeq());
  });

  it('un événement d’une transaction encore ouverte retient le curseur, puis est traité à sa validation', async () => {
    const w = await newWorld();
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    let inserted = () => {};
    const ready = new Promise<void>((resolve) => (inserted = resolve));
    const open = owner.transaction().execute(async (trx) => {
      await emit(
        'VoyageArrived',
        { ...arrival(w, w.house), toCityId: w.kalliste, fromCityId: w.elaia },
        trx,
      );
      inserted();
      await held;
    });
    await ready;
    await emit('VoyageArrived', arrival(w, w.house));
    // L'arrivée validée la seconde est notifiée sans attendre la première ; le curseur, lui, attend.
    expect(await fill()).toMatchObject({ created: 1, stuck: true });
    expect(await notified(w.alice)).toEqual(['ship_arrived {"city": "elaia"}']);
    release();
    await open;
    expect(await fill()).toMatchObject({ created: 1, stuck: false });
    expect(await notified(w.alice)).toEqual([
      'ship_arrived {"city": "kalliste"}',
      'ship_arrived {"city": "elaia"}',
    ]);
    expect((await cursor())?.seq).toBe(await lastSeq());
  });
});
