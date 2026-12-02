import { randomUUID } from 'node:crypto';
import { createConfigLoader } from '@oikos/config';
import { IDEMPOTENCY_HEADER } from '@oikos/contracts';
import { createDb, serviceRoleUrl } from '@oikos/db';
import { bottomryArrivals, voyageArrivals } from '@oikos/engine';
import { createRng, dailyCloseAt, gameDayAt } from '@oikos/sim';
import { expect, type Page } from '@playwright/test';
import { sql, type Transaction } from 'kysely';
import type { GameDatabase } from '@oikos/db';
import { inTransaction, WORLD_ID } from './city-fixtures';

// Jeu d'essai du parcours de la bêta (#766). Les cités sont celles du monde du seed (douze) ; le parcours n'écrit que
// dans Agrotera, Phrourion et Chalkeia, où aucune autre suite ne joue. Les gardes de la base sont levées le temps d'une transaction,
// comme pour la charge d'archonte de `city-fixtures.ts` : un état qui demanderait des jours de jeu est posé tel que le
// moteur l'écrirait.
export const AGROTERA_ID = '01900000-0000-7000-8000-000000000124';
export const PHROURION_ID = '01900000-0000-7000-8000-000000000125';
export const CHALKEIA_ID = '01900000-0000-7000-8000-000000000127';

export const LEAGUE_NAME = 'Ligue des Sporades';
/** Maison citoyenne d'Agrotera que le vote d'ostracisme nomme. */
export const TARGET_NAME = 'Aristarque';
type Trx = Transaction<GameDatabase>;

/** Scène d'une cité : sa maison d'archonte, en charge, avec ses identifiants fixes. */
const SCENES = [
  [AGROTERA_ID, 'e766a1', 'Pentakosioi'],
  [PHROURION_ID, 'e766a2', 'Phylarques'],
] as const;
const id = (tail: string, kind: 'user' | 'house') =>
  `01900000-0000-7000-8000-${kind === 'user' ? '0000' : '1000'}${tail.padStart(8, '0')}`;
const TARGET = { user: id('e766b1', 'user'), house: id('e766b1', 'house') };
const BLAZON = '{"shape":"hoplon","tincture":"aegean","emblem":"owl"}';

/** Maison de scène : son compte, sa maison et sa citoyenneté, acquise (comme à la clôture qui la promeut). */
async function citizenHouse(trx: Trx, userId: string, houseId: string, name: string, city: string) {
  await sql`insert into auth.users (id, email) values (${userId}, ${`e2e-${houseId}@example.test`})
    on conflict do nothing`.execute(trx);
  await sql`insert into game.houses (id, world_id, user_id, name, blazon)
    values (${houseId}, ${WORLD_ID}, ${userId}, ${name}, ${BLAZON}::jsonb) on conflict do nothing`.execute(
    trx,
  );
  await sql`insert into game.citizenships (house_id, city_id) values (${houseId}, ${city})
    on conflict do nothing`.execute(trx);
  await naturalize(trx, houseId);
}
export const naturalize = (trx: Trx, houseId: string) =>
  sql`update game.citizenships set status = 'citizen', since = now()
    where house_id = ${houseId} and status = 'metic'`.execute(trx);

/** Lève les gardes d'utilisateur des tables le temps de `run`, comme `league-fixtures.ts`. */
async function unguarded<T>(trx: Trx, tables: string[], run: () => Promise<T>): Promise<T> {
  for (const table of tables)
    await sql`alter table ${sql.table(`game.${table}`)} disable trigger user`.execute(trx);
  try {
    const done = await run();
    // Les contrôles différés se font avant de rétablir les gardes, qui n'y survivent pas.
    await sql`set constraints all immediate`.execute(trx);
    return done;
  } finally {
    for (const table of tables)
      await sql`alter table ${sql.table(`game.${table}`)} enable trigger user`.execute(trx);
  }
}

/** Charge d'archonte de la cité pour la maison, un an : une élection déjà dépouillée et sa charge. */
async function archon(trx: Trx, city: string, house: string) {
  const held = await sql`select 1 from game.offices where city_id = ${city} and office = 'archon'
    and house_id = ${house} and vacated_at is null and ends_at > now()`.execute(trx);
  if (held.rows.length > 0) return;
  await unguarded(trx, ['elections', 'offices'], async () => {
    await sql`update game.offices set vacated_at = now() where city_id = ${city} and office = 'archon'
      and vacated_at is null and starts_at <= now() and now() < ends_at`.execute(trx);
    await sql`with e as (insert into game.elections (world_id, city_id, office, candidacy_opens_at, voting_opens_at,
        voting_closes_at, term_ends_at, tallied_at)
      values (${WORLD_ID}, ${city}, 'archon', now() - interval '3 days', now() - interval '2 days',
        now() - interval '1 minute', now() + interval '1 year', now()) returning *)
      insert into game.offices (world_id, city_id, office, house_id, election_id, starts_at, ends_at)
      select world_id, city_id, office, ${house}, id, voting_closes_at, term_ends_at from e`.execute(
      trx,
    );
  });
}

/** Décret de la charge d'archonte de la cité, au vote (un an) ou déjà adopté, posé gardes levées. */
async function decree(
  trx: Trx,
  city: string,
  house: string,
  model: string,
  params: object,
  adopted = false,
) {
  const office = await sql<{ id: string }>`select id from game.offices where city_id = ${city}
    and office = 'archon' and house_id = ${house} and vacated_at is null order by starts_at desc limit 1`.execute(
    trx,
  );
  const state = adopted
    ? sql`'adopted', now() - interval '7 days', 1, 1, 0`
    : sql`'proposed', null, null, null, null`;
  const closes = adopted ? sql`now() - interval '7 days'` : sql`now() + interval '1 year'`;
  const { rows } = await sql<{
    id: string;
  }>`insert into game.decrees (world_id, city_id, model, params, office_id,
      proposed_by, proposed_at, voting_closes_at, quorum_bps, status, tallied_at, electorate, votes_for, votes_against)
    values (${WORLD_ID}, ${city}, ${model}, ${JSON.stringify(params)}::jsonb, ${office.rows[0]?.id}, ${house},
      now() - interval '9 days', ${closes}, 0, ${state}) returning id`.execute(trx);
  return rows[0]?.id;
}

/**
 * Scène du parcours : une charge d'archonte à Agrotera et à Phrourion, une maison citoyenne d'Agrotera que le vote
 * nomme, la ligue des Sporades (hégémon Phrourion), un décret d'entrée dans la ligue au vote à Agrotera et un vote
 * d'ostracisme ouvert à Agrotera. Se rejoue sans rien doubler.
 */
export const setUpBetaTowns = () =>
  inTransaction(async (trx) => {
    await sql`select pg_advisory_xact_lock(hashtext('e2e:beta-towns'))`.execute(trx);
    for (const [city, tail, name] of SCENES)
      await citizenHouse(trx, id(tail, 'user'), id(tail, 'house'), name, city);
    await citizenHouse(trx, TARGET.user, TARGET.house, TARGET_NAME, AGROTERA_ID);
    const [agrotera, phrourion] = SCENES.map(([city, tail]) => [city, id(tail, 'house')] as const);
    if (!agrotera || !phrourion) throw new Error('scène incomplète');
    await archon(trx, agrotera[0], agrotera[1]);
    await archon(trx, phrourion[0], phrourion[1]);
    await unguarded(
      trx,
      ['decrees', 'leagues', 'league_members', 'ostracisms', 'ostraca'],
      async () => {
        let league = (
          await sql<{
            id: string;
          }>`select id from game.leagues where world_id = ${WORLD_ID} and name = ${LEAGUE_NAME}`.execute(
            trx,
          )
        ).rows[0]?.id;
        if (!league) {
          const founding = await decree(
            trx,
            phrourion[0],
            phrourion[1],
            'league_found',
            { name: LEAGUE_NAME },
            true,
          );
          league = (
            await sql<{
              id: string;
            }>`insert into game.leagues (world_id, name, hegemon_city_id, founding_decree_id)
            values (${WORLD_ID}, ${LEAGUE_NAME}, ${phrourion[0]}, ${founding}) returning id`.execute(
              trx,
            )
          ).rows[0]?.id;
          await sql`insert into game.league_members (league_id, world_id, city_id, entry_decree_id)
          values (${league}, ${WORLD_ID}, ${phrourion[0]}, ${founding})`.execute(trx);
        }
        const asking =
          await sql`select 1 from game.decrees where city_id = ${agrotera[0]} and model = 'league_join'
        and status = 'proposed' and voting_closes_at > now() + interval '1 day'`.execute(trx);
        if (asking.rows.length === 0)
          await decree(trx, agrotera[0], agrotera[1], 'league_join', { leagueId: league });
        const open =
          await sql`select 1 from game.ostracisms where city_id = ${agrotera[0]} and tallied_at is null
        and voting_closes_at > now() + interval '1 day'`.execute(trx);
        if (open.rows.length === 0) {
          const vote = await decree(trx, agrotera[0], agrotera[1], 'ostracism', {}, true);
          await sql`insert into game.ostracisms (world_id, city_id, decree_id, opened_at, voting_closes_at, quorum_bps,
            ostracism_days) values (${WORLD_ID}, ${agrotera[0]}, ${vote}, now() - interval '1 day',
            now() + interval '1 year', 2000, 7)`.execute(trx);
        }
      },
    );
  });

/** Liturgie désignée à la maison (une fête, dû de 600 oboles, à accomplir sous trois jours), sans rien payer. */
export const setUpLiturgy = (houseName: string) =>
  inTransaction(async (trx) => {
    const house = await sql<{
      id: string;
    }>`select id from game.houses where name = ${houseName}`.execute(trx);
    await unguarded(trx, ['liturgies'], () =>
      sql`insert into game.liturgies (world_id, city_id, house_id, season, genre, due, designated_day, due_day, due_at)
        values (${WORLD_ID}, ${AGROTERA_ID}, ${house.rows[0]?.id}, 9001, 'festival', 600, 1, 4, now() + interval '3 days')`.execute(
        trx,
      ),
    );
  });

const db = () => createDb(process.env['DATABASE_URL'] ?? '');
const own = <T>(run: (conn: ReturnType<typeof db>) => Promise<T>) => {
  const conn = db();
  return run(conn).finally(() => conn.destroy());
};

/** Monnaie de plus pour la maison, par une écriture du grand livre depuis le robinet des récompenses. */
export const fund = (houseName: string, oboles: number) =>
  inTransaction(async (trx) => {
    const { rows } = await sql<{
      id: string;
    }>`insert into game.ledger_entries (world_id, kind, meta)
      values (${WORLD_ID}, 'e2e.fund', '{}') returning id`.execute(trx);
    await sql`insert into game.ledger_lines (entry_id, account_id, amount)
      select ${rows[0]?.id}, a.id, case when a.kind = 'system' then ${-oboles}::bigint else ${oboles}::bigint end
      from game.accounts a where a.world_id = ${WORLD_ID} and (a.system_key = 'faucet_rewards'
        or a.house_id = (select id from game.houses where name = ${houseName}) and a.kind = 'house')`.execute(
      trx,
    );
  });

/** Pose des unités produites dans l'entrepôt de la maison, dans la cité. */
export const give = (houseName: string, goodId: string, quantity: number, cityId: string) =>
  inTransaction(async (trx) => {
    const { rows } = await sql<{
      id: string;
    }>`select id from game.houses where name = ${houseName}`.execute(trx);
    await sql`insert into game.inventories (world_id, house_id, city_id, good_id)
      values (${WORLD_ID}, ${rows[0]?.id}, ${cityId}, ${goodId}) on conflict do nothing`.execute(
      trx,
    );
    await sql`insert into game.stock_ledger (world_id, good_id, quantity, from_system, to_inventory_id, kind)
      select world_id, good_id, ${quantity}, 'production', id, 'test' from game.inventories
      where house_id = ${rows[0]?.id} and city_id = ${cityId} and good_id = ${goodId}`.execute(trx);
  });

/**
 * Annule les ordres encore ouverts de la maison nommée, par la commande de jeu (le stock et le séquestre sont rendus
 * par la base) : un ordre resté ouvert après un échec fausserait la tentative suivante, qui s'y heurterait.
 */
export async function cancelOpenOrders(page: Page, houseName: string) {
  const { rows } = await inTransaction((trx) =>
    sql<{ id: string }>`select id from game.orders where status = 'open'
      and house_id = (select id from game.houses where name = ${houseName})`.execute(trx),
  );
  for (const order of rows) await command(page, 'market.cancelOrder', { orderId: order.id });
}

/** Identifiant de la maison nommée. */
export const houseId = (name: string) =>
  inTransaction(async (trx) => {
    const { rows } = await sql<{
      id: string;
    }>`select id from game.houses where name = ${name}`.execute(trx);
    if (!rows[0]) throw new Error(`Maison ${name} introuvable`);
    return rows[0].id;
  });

/** Commande de l'API de jeu, envoyée au nom du compte connecté sur la page (le banquier n'a pas d'écran de ce prêt). */
export async function command<T = Record<string, unknown>>(
  page: Page,
  name: string,
  input: object,
): Promise<T> {
  const token = await page.evaluate(() => {
    const key = Object.keys(localStorage).find((each) => /^sb-.*-auth-token$/.test(each));
    return key
      ? (JSON.parse(localStorage.getItem(key) ?? '{}') as { access_token?: string }).access_token
      : undefined;
  });
  expect(token, 'jeton de la session').toBeTruthy();
  const reply = await page.request.post(`/api/commands/${name}`, {
    headers: { authorization: `Bearer ${token}`, [IDEMPOTENCY_HEADER]: randomUUID() },
    data: input,
  });
  const body = (await reply.json()) as { ok: boolean; data?: T };
  expect(body.ok, `${name} : ${JSON.stringify(body)}`).toBe(true);
  return body.data as T;
}

/**
 * Le voyage de la maison est échu (gardes levées le temps de l'écriture), puis le moteur le décharge et règle son prêt
 * maritime, dans l'ordre du tick (`voyageArrivals`, puis `bottomryArrivals`).
 */
export async function arrive(houseName: string) {
  await own(async (conn) => {
    await conn.transaction().execute(async (trx) => {
      await sql`alter table game.voyages disable trigger voyages_guard, disable trigger voyages_settled`.execute(
        trx,
      );
      await sql`update game.voyages set departed_at = now() - interval '5 hours', arrives_at = now() - interval '1 hour'
        where house_id = (select id from game.houses where name = ${houseName})`.execute(trx);
      await sql`alter table game.voyages enable trigger voyages_guard, enable trigger voyages_settled`.execute(
        trx,
      );
    });
    const { config } = await createConfigLoader(conn).at(new Date());
    await conn.transaction().execute(async (trx) => {
      const context = {
        trx,
        worldId: WORLD_ID,
        index: 0,
        scheduledAt: new Date(),
        config,
        rng: createRng('e2e'),
        dailyClose: false,
        seasonSwitch: false,
        catchUp: false,
      };
      await voyageArrivals.run(context);
      await bottomryArrivals.run(context);
    });
  });
}

/** Jour de jeu courant, selon l'horloge de la configuration en vigueur. */
const today = () =>
  own(async (conn) =>
    gameDayAt(new Date(), (await createConfigLoader(conn).at(new Date())).config.clock),
  );

/**
 * Conflit de course en cours entre Agrotera (qui le déclare) et Chalkeia, décret d'archonte à l'appui. Une guerre de
 * course n'est pas dessinée sur la carte et n'allonge que les routes entre les deux camps : aucune autre suite n'y joue.
 */
export async function setUpConflict() {
  const day = await today();
  await inTransaction(async (trx) => {
    await sql`select pg_advisory_xact_lock(hashtext('e2e:beta-conflict'))`.execute(trx);
    const live = await sql`select 1 from game.conflicts where declaring_city_id = ${AGROTERA_ID}
      and target_city_id = ${CHALKEIA_ID} and ended_at is null and end_day > ${day + 30}`.execute(
      trx,
    );
    if (live.rows.length > 0) return;
    await unguarded(trx, ['decrees', 'conflicts', 'conflict_sides'], async () => {
      const declaration = await decree(
        trx,
        AGROTERA_ID,
        id('e766a1', 'house'),
        'conflict_declare',
        { kind: 'privateering', targetCityId: CHALKEIA_ID },
        true,
      );
      const { rows } = await sql<{
        id: string;
      }>`insert into game.conflicts (world_id, kind, declaration_decree_id,
          declaring_city_id, target_city_id, effect_bps, start_day, end_day)
        values (${WORLD_ID}, 'privateering', ${declaration}, ${AGROTERA_ID}, ${CHALKEIA_ID}, 2500, ${day - 1},
          ${day + 400}) returning id`.execute(trx);
      await sql`insert into game.conflict_sides (conflict_id, world_id, city_id, side) values
        (${rows[0]?.id}, ${WORLD_ID}, ${AGROTERA_ID}, 'declarer'), (${rows[0]?.id}, ${WORLD_ID}, ${CHALKEIA_ID}, 'target')`.execute(
        trx,
      );
    });
  });
}

/** Hybris de la maison au palier « excessive » et présage de Némésis en cours, tels que la clôture les écrirait. */
export async function setUpHubris(houseName: string, text: { fr: string; en: string }) {
  const day = await today();
  await inTransaction((trx) =>
    unguarded(trx, ['hubris', 'nemesis_omens'], async () => {
      const house = await sql<{
        id: string;
      }>`select id from game.houses where name = ${houseName}`.execute(trx);
      await sql`insert into game.hubris (house_id, world_id, gauge) values (${house.rows[0]?.id}, ${WORLD_ID}, 6000)
        on conflict (house_id) do update set gauge = 6000`.execute(trx);
      await sql`insert into game.nemesis_omens (world_id, house_id, model, text_fr, text_en, omen_day, due_day)
        values (${WORLD_ID}, ${house.rows[0]?.id}, 'lawsuit', ${text.fr}, ${text.en}, ${day}, ${day + 3})`.execute(
        trx,
      );
    }),
  );
}

/**
 * Escale d'un marchand étranger à Agrotera, une journée : il vend de l'étain (50 unités à 30 oboles). Une escale naît de
 * la clôture qui la planifie ; sa garde est levée, et la clôture de la veille posée si elle manque, comme pour l'oracle
 * de `city-fixtures.ts`. Rend l'identifiant de l'offre.
 */
export async function setUpMerchant() {
  const day = await today();
  const start = day + 10 + Math.floor(Math.random() * 100_000);
  return inTransaction(async (trx) => {
    const { id: versionId, config } = await createConfigLoader(trx).at(new Date());
    await sql`insert into game.daily_closes (world_id, game_day, close_at, config_version_id)
      values (${WORLD_ID}, ${day - 1}, ${dailyCloseAt(day - 1, config.clock)}, ${versionId})
      on conflict do nothing`.execute(trx);
    return unguarded(trx, ['merchant_visits', 'merchant_offers'], async () => {
      const visit = await sql<{
        id: string;
      }>`insert into game.merchant_visits (world_id, model, city_id, planned_day,
          start_day, end_day, starts_at, ends_at, seed)
        values (${WORLD_ID}, 'phoenician', ${AGROTERA_ID}, ${day - 1}, ${start}, ${start + 2}, now() - interval '1 hour',
          now() + interval '1 day', ${'0'.repeat(64)}) returning id`.execute(trx);
      const offer = await sql<{
        id: string;
      }>`insert into game.merchant_offers (world_id, visit_id, good_id, side,
          quantity, price_oboles)
        values (${WORLD_ID}, ${visit.rows[0]?.id}, 'tin', 'sell', 50, 30) returning id`.execute(
        trx,
      );
      return offer.rows[0]?.id ?? '';
    });
  });
}

interface Device {
  p256dh: string;
  auth: string;
  privateKey: Buffer;
}
/** Ce que `@oikos/engine/notifications-e2e` exporte, vu du client : seulement les formes que ce parcours emploie. */
interface PushKit {
  newDevice(): Device;
  decryptPayload(body: Buffer, device: Device): Buffer;
  startFakePushService(): Promise<{
    received: { path: string; body: Buffer }[];
    fetch: unknown;
    close(): Promise<void>;
  }>;
  generateVapidKeys(): { privateKey: string };
  vapidFromPrivateKey(key: string, subject: string): unknown;
  planPushes(db: unknown, options: unknown): Promise<unknown>;
  deliverPushes(db: unknown, options: unknown): Promise<unknown>;
  TRADE_SOURCE: {
    recipients(
      db: unknown,
      event: { type: string; payload: unknown },
    ): Promise<
      { userId: string; order?: string; params: Record<string, string | number> }[] | null
    >;
  };
}
const KIT_FUNCTIONS = [
  'newDevice',
  'decryptPayload',
  'startFakePushService',
  'generateVapidKeys',
  'vapidFromPrivateKey',
  'planPushes',
  'deliverPushes',
] as const;

/**
 * Pièces du moteur pour préparer et envoyer une notification : la fonction exportée du moteur
 * (`apps/engine/src/notifications/e2e-kit.ts`, typée et compilée avec lui) est chargée à l'exécution, et sa forme est
 * vérifiée ici. Le client (bibliothèque DOM) ne peut pas la compiler : ses types d'envoi (`RequestInit`) diffèrent de
 * ceux de Node, et une importation statique casserait `pnpm typecheck`. Une pièce renommée ou retirée du moteur fait
 * échouer le parcours par un message qui la nomme, non par une erreur obscure au premier appel.
 */
async function loadPushKit(): Promise<PushKit> {
  const specifier = '@oikos/engine/notifications-e2e';
  const kit = (await import(specifier)) as Record<string, unknown>;
  for (const name of KIT_FUNCTIONS)
    if (typeof kit[name] !== 'function')
      throw new Error(`${specifier} : « ${name} » n'est plus une fonction exportée`);
  const source = kit['TRADE_SOURCE'] as { recipients?: unknown } | undefined;
  if (typeof source?.recipients !== 'function')
    throw new Error(`${specifier} : « TRADE_SOURCE.recipients » n'est plus une fonction`);
  return kit as unknown as PushKit;
}

/**
 * Une notification d'ordre exécuté part vers l'appareil de la maison, dans la langue de son compte : l'échange est lu
 * dans les événements de domaine, la notification naît comme la tâche du moteur la pose (`TRADE_SOURCE`, sans toucher
 * à son curseur, que partagent les autres suites), puis les envois sont préparés et partis vers un service push
 * factice, qui les déchiffre avec les clés de l'appareil. Rend les charges reçues par cet appareil.
 */
export async function pushOrderExecuted(
  houseName: string,
  sellOrderId: string,
  locale: 'fr' | 'en',
) {
  const kit = await loadPushKit();
  const service = await kit.startFakePushService();
  const device = kit.newDevice();
  const path = `/fcm/send/${randomUUID()}`;
  const vapid = kit.vapidFromPrivateKey(
    kit.generateVapidKeys().privateKey,
    'mailto:e2e@example.test',
  );
  const service_ = createDb(serviceRoleUrl(process.env['DATABASE_URL'] ?? ''));
  try {
    await own(async (conn) => {
      const { rows } = await sql<{
        user_id: string;
      }>`select user_id from game.houses where name = ${houseName}`.execute(conn);
      const userId = rows[0]?.user_id;
      await sql`insert into game.account_locales (user_id, locale) values (${userId}, ${locale})
        on conflict (user_id) do update set locale = ${locale}`.execute(conn);
      await sql`insert into game.push_subscriptions (user_id, endpoint, p256dh, auth, device)
        values (${userId}, ${`https://fcm.googleapis.com${path}`}, ${device.p256dh}, ${device.auth}, 'Firefox')`.execute(
        conn,
      );
      const events = await conn
        .selectFrom('game.domain_events')
        .select(['id', 'type', 'payload'])
        .where('type', '=', 'TradeExecuted')
        .where(sql<string>`payload ->> 'sellOrderId'`, '=', sellOrderId)
        .execute();
      expect(events.length, "l'échange de l'ordre").toBeGreaterThan(0);
      for (const event of events)
        for (const { params, order, userId: to } of (await kit.TRADE_SOURCE.recipients(conn, {
          type: event.type,
          payload: event.payload,
        })) ?? [])
          if (order && to === userId)
            await conn
              .insertInto('game.notifications')
              .values({
                user_id: to,
                type: 'order_executed',
                event_id: event.id,
                params: JSON.stringify(params),
              })
              .onConflict((conflict) => conflict.columns(['event_id', 'user_id']).doNothing())
              .execute();
    });
    const options = { now: new Date(), config: createConfigLoader(service_) };
    await kit.planPushes(service_, options);
    await kit.deliverPushes(service_, { ...options, vapid, fetch: service.fetch });
    return service.received
      .filter((request) => request.path === path)
      .map(
        (request) =>
          JSON.parse(kit.decryptPayload(request.body, device).toString()) as Record<string, string>,
      );
  } finally {
    await Promise.all([service.close(), service_.destroy()]);
  }
}
