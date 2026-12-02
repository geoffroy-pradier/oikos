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

  it('les rangs de transactions annulées sont attendus `gapSeconds`, puis passés tous d’un coup', async () => {
    const w = await newWorld();
    const rolledBack = () =>
      owner
        .transaction()
        .execute(async (trx) => {
          await emit('VoyageArrived', arrival(w, w.house), trx);
          throw new Error('annulée');
        })
        .catch(() => undefined);
    // Trois trous entrelacés, comme une clôture annulée entre des commandes validées.
    for (let index = 0; index < 3; index += 1) {
      await rolledBack();
      await emit('VoyageArrived', arrival(w, w.house));
    }
    const start = new Date();
    const at = (seconds: number) => new Date(start.getTime() + seconds * 1000);
    const stuck = await fill(start, { gapSeconds: 600 });
    expect(stuck).toMatchObject({ created: 3, stuck: true, passed: 0 });
    // Un trou de plus, apparu pendant l'attente : il attendra la sienne.
    await rolledBack();
    await emit('VoyageArrived', arrival(w, w.house));
    expect(await fill(at(599), { gapSeconds: 600 })).toMatchObject({
      cursor: stuck.cursor,
      created: 1,
      stuck: true,
      passed: 0,
    });
    const first = await fill(at(600), { gapSeconds: 600 });
    expect(first).toMatchObject({ created: 0, stuck: true, passed: 3 });
    expect(await fill(at(1_199), { gapSeconds: 600 })).toMatchObject({ cursor: first.cursor });
    const last = await fill(at(1_200), { gapSeconds: 600 });
    expect(last).toMatchObject({ created: 0, stuck: false, passed: 1, cursor: await lastSeq() });
    expect(await notified(w.alice)).toHaveLength(4);
  });

  it('chaque événement d’une maison notifie son compte, avec les seules variables de ses textes', async () => {
    const w = await newWorld();
    await emit('VoyageArrived', arrival(w, w.house));
    await emit('LiturgyAssigned', {
      liturgyId: randomUUID(),
      houseId: w.house,
      cityId: w.kalliste,
      season: 4,
      genre: 'trierarchy',
      due: 1_200,
      dueDay: 30,
      dueAt: '2026-12-30T03:00:00.000Z',
    });
    await emit('LoanDueSoon', {
      loanId: randomUUID(),
      houseId: w.house,
      outstanding: 501,
      dueDay: 12,
      dueAt: '2026-12-12T03:00:00.000Z',
      gameDay: 9,
    });
    await emit('OmenReceived', {
      omenId: randomUUID(),
      houseId: w.house,
      model: 'lawsuit',
      omenDay: 9,
      dueDay: 11,
    });
    // Une charge qui ne suit pas son schéma est écartée, sans notification ni erreur.
    await emit('LiturgyAssigned', { liturgyId: randomUUID(), houseId: w.house });
    const summary = await fill();
    expect(summary).toMatchObject({ read: 5, created: 4, invalid: 1, stuck: false });
    expect(summary.cursor).toBe(await lastSeq());
    expect(await notified(w.alice)).toEqual([
      'ship_arrived {"city": "elaia"}',
      'liturgy_assigned {"due": 1200, "city": "kalliste", "genre": "trierarchy"}',
      'loan_due {"days": 3, "outstanding": 501}',
      'omen {"days": 2}',
    ]);
    // Rien ne nomme la maison, un autre joueur ni le présage : la liste n'en dit pas plus que les textes.
    const { rows } = await sql<{ n: string }>`select count(*)::text as n from game.notifications
      where params::text ~ ${`${w.house}|Alcm|lawsuit`}`.execute(owner);
    expect(rows[0]?.n).toBe('0');
  });

  it('un échange notifie le compte de chaque ordre de joueur qu’il exécute, jamais celui d’une maison PNJ', async () => {
    const w = await newWorld();
    const bob = randomUUID();
    const [sell, buy, npcSell, bobHouse] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    await owner.transaction().execute(async (trx) => {
      await sql`insert into auth.users (id, email) values (${bob}, ${`${bob}@example.test`})`.execute(
        trx,
      );
      await sql`insert into game.houses (id, world_id, user_id, name, blazon) values (${bobHouse}, ${w.worldId}, ${bob},
        'Philaïdes', '{}')`.execute(trx);
      await sql`alter table game.orders disable trigger user`.execute(trx);
      await sql`insert into game.orders (id, world_id, city_id, house_id, good_id, side, price, quantity, remaining)
        values (${sell}, ${w.worldId}, ${w.kalliste}, ${w.house}, 'olive_oil', 'sell', 30, 10, 4),
          (${buy}, ${w.worldId}, ${w.kalliste}, ${bobHouse}, 'olive_oil', 'buy', 30, 8, 1),
          (${npcSell}, ${w.worldId}, ${w.kalliste}, ${w.npc}, 'olive_oil', 'sell', 31, 5, 5)`.execute(
        trx,
      );
      await sql`alter table game.orders enable trigger user`.execute(trx);
    });
    const trade = (sellOrderId: string, buyOrderId: string | null, quantity: number) => ({
      tradeId: randomUUID(),
      cityId: w.kalliste,
      goodId: 'olive_oil',
      sellOrderId,
      buyOrderId,
      price: 30,
      quantity,
    });
    await emit('TradeExecuted', trade(sell, buy, 6));
    // Vente à la demande finale des PNJ : seul le vendeur ; ordre d'une maison PNJ acheté par Bob : seul Bob.
    await emit('TradeExecuted', trade(sell, null, 2));
    await emit('TradeExecuted', trade(npcSell, buy, 1));
    expect(await fill()).toMatchObject({ read: 3, created: 4 });
    const line = (side: string, quantity: number) =>
      `order_executed {"city": "kalliste", "good": "olive_oil", "side": "${side}", "price": 30, "quantity": ${quantity}}`;
    expect(await notified(w.alice)).toEqual([line('sell', 6), line('sell', 2)]);
    expect(await notified(bob)).toEqual([line('buy', 6), line('buy', 1)]);
  });

  it('les exécutions d’un même ordre dans une même transaction ne font qu’une notification (#1325), sans doublon rejouée', async () => {
    const w = await newWorld();
    const [sell, other] = [randomUUID(), randomUUID()];
    await owner.transaction().execute(async (trx) => {
      await sql`alter table game.orders disable trigger user`.execute(trx);
      await sql`insert into game.orders (id, world_id, city_id, house_id, good_id, side, price, quantity, remaining)
        values (${sell}, ${w.worldId}, ${w.kalliste}, ${w.house}, 'olive_oil', 'sell', 30, 100, 40),
          (${other}, ${w.worldId}, ${w.kalliste}, ${w.house}, 'wheat', 'sell', 5, 10, 10)`.execute(
        trx,
      );
      await sql`alter table game.orders enable trigger user`.execute(trx);
    });
    const trade = (sellOrderId: string, goodId: string, price: number, quantity: number) => ({
      tradeId: randomUUID(),
      cityId: w.kalliste,
      goodId,
      sellOrderId,
      buyOrderId: null,
      price,
      quantity,
    });
    // Un tick : six échanges du même ordre (la demande des PNJ) et un d'un autre ordre, dans une transaction.
    const first = await owner.transaction().execute(async (trx) => {
      const ids = [];
      for (const [price, quantity] of [
        [30, 10],
        [31, 10],
        [32, 20],
        [30, 10],
        [30, 5],
        [29, 5],
      ] as const) {
        ids.push(await emit('TradeExecuted', trade(sell, 'olive_oil', price, quantity), trx));
      }
      await emit('TradeExecuted', trade(other, 'wheat', 5, 3), trx);
      return ids[0];
    });
    // Le tick suivant : une autre transaction, donc une autre notification pour le même ordre.
    await emit('TradeExecuted', trade(sell, 'olive_oil', 30, 4));
    expect(await fill()).toMatchObject({ read: 8, created: 3 });
    const line = (good: string, price: number, quantity: number) =>
      `order_executed {"city": "kalliste", "good": "${good}", "side": "sell", "price": ${price}, "quantity": ${quantity}}`;
    // 10 × 30 + 10 × 31 + 20 × 32 + 10 × 30 + 5 × 30 + 5 × 29 = 1 845 oboles pour 60 : 30,75, soit 31.
    expect(await notified(w.alice)).toEqual([
      line('olive_oil', 31, 60),
      line('wheat', 5, 3),
      line('olive_oil', 30, 4),
    ]);
    const { rows } = await sql<{ event_id: string }>`select event_id from game.notifications
      where user_id = ${w.alice} and params ->> 'good' = 'olive_oil' and params ->> 'quantity' = '60'`.execute(
      owner,
    );
    // Désignée par son contenu : les trois notifications ont le même `created_at` et des `id` de la même milliseconde.
    expect(rows.map((row) => row.event_id)).toEqual([first]);
    // Rejoué depuis le début : aucune notification de plus.
    await sql`update game.event_cursors set seq = seq - 8 where consumer = 'notifications'`.execute(
      owner,
    );
    expect(await fill()).toMatchObject({ read: 8, created: 0 });
    expect(await notified(w.alice)).toHaveLength(3);
  });

  it('au plus `batchSize` événements par passage, le reste au suivant', async () => {
    const w = await newWorld();
    for (let index = 0; index < 12; index += 1) await emit('VoyageArrived', arrival(w, w.house));
    expect(await fill(new Date(), { batchSize: 10 })).toMatchObject({ read: 10, created: 10 });
    expect(await fill(new Date(), { batchSize: 10 })).toMatchObject({ read: 2, created: 2 });
    expect(await notified(w.alice)).toHaveLength(12);
  });
});
