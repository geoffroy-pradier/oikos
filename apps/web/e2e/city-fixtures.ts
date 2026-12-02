import { createConfigLoader } from '@oikos/config';
import { createDb, type GameDatabase } from '@oikos/db';
import { dailyCloseAt, gameDayAt, olympiadGameDays, olympiadOfGameDay } from '@oikos/sim';
import { sql, type Transaction } from 'kysely';
import { KALLISTE_ID } from './helpers';

/**
 * Jeu d'essai de l'onglet Cité (#264), dans le monde du seed : une élection d'archonte de Kallistè en dépôt
 * des candidatures, et un décret au vote proposé par la maison Acropole, posée en base, qui tient la charge
 * d'archonte. L'écran ne lit que les maisons qu'il cite (#441) : son nom n'a plus à passer en tête de l'ordre
 * alphabétique, même dans une base locale de plus de 1 000 maisons. Les deux formats tournent en même temps
 * sur une base gardée d'un passage à l'autre : la mise en place est sérialisée par un verrou et réutilise ce
 * qui existe. Les fenêtres durent un an, pour qu'un passage suivant les trouve encore ouvertes.
 */
let current: ReturnType<typeof createDb> | undefined;
/**
 * Connexion du jeu d'essai, ouverte à la demande : plusieurs fichiers de test s'en servent et chacun la referme à
 * la fin (`closeCityDb`) ; quand Playwright les joue dans le même processus, le suivant en rouvre une.
 */
export const closeCityDb = async () => {
  const closing = current;
  current = undefined;
  await closing?.destroy();
};
export const WORLD_ID = '01900000-0000-7000-8000-000000000001';
/**
 * Scène d'une cité : son élection ouverte, sa maison d'archonte en charge et son décret au vote. Kallistè a Acropole,
 * dont la charge ne change jamais ; les scénarios « archonte » ont leur propre cité (Delphis), où la base n'admet
 * qu'un archonte en charge (#1101) : le leur y remplace celui de la scène, sans toucher à Kallistè (#1415).
 */
interface Scene {
  cityId: string;
  user: string;
  house: string;
  email: string;
  archonName: string;
}
const KALLISTE_SCENE: Scene = {
  cityId: KALLISTE_ID,
  user: '01900000-0000-7000-8000-00000000e264',
  house: '01900000-0000-7000-8000-00000000e265',
  email: 'e2e-acropole@example.test',
  archonName: 'Acropole',
};
const ARCHON_SCENE: Scene = {
  cityId: '01900000-0000-7000-8000-000000000123',
  user: '01900000-0000-7000-8000-00000000e266',
  house: '01900000-0000-7000-8000-00000000e267',
  email: 'e2e-prytanis@example.test',
  archonName: 'Prytanis',
};
export const ARCHON_NAME = KALLISTE_SCENE.archonName;
/** Cité où la maison d'un scénario « archonte » se fonde, et nom de l'archonte de sa scène. */
export const archonScenario = { cityId: ARCHON_SCENE.cityId, archonName: ARCHON_SCENE.archonName };
type Trx = Transaction<GameDatabase>;
export const inTransaction = <T>(run: (trx: Trx) => Promise<T>) =>
  (current ??= createDb(process.env['DATABASE_URL'] ?? '')).transaction().execute(run);

/** La maison passe citoyenne de Kallistè, comme à la clôture qui la promeut. */
const naturalize = (trx: Trx, houseId: string) =>
  sql`update game.citizenships set status = 'citizen', since = now()
    where house_id = ${houseId} and status = 'metic'`.execute(trx);

/**
 * Charge d'archonte de la cité pour la maison, depuis `since` et jusqu'à `until` : une charge ne naît que
 * d'un dépouillement, on pose donc une élection déjà dépouillée et sa charge, gardes levées le temps de la
 * transaction. Deux charges posées dans une transaction ont chacune leur `since` : une élection par mandat.
 * La base n'admet qu'un archonte en charge par cité (#1101) : celui qui l'est la quitte d'abord.
 */
async function archon(trx: Trx, cityId: string, houseId: string, since: string, until: string) {
  await sql`alter table game.elections disable trigger elections_guard`.execute(trx);
  await sql`alter table game.offices disable trigger offices_guard`.execute(trx);
  await sql`update game.offices set vacated_at = now() where city_id = ${cityId} and office = 'archon'
    and vacated_at is null and starts_at <= now() and now() < ends_at`.execute(trx);
  await sql`with e as (insert into game.elections (world_id, city_id, office, candidacy_opens_at, voting_opens_at, voting_closes_at, term_ends_at, tallied_at)
      values (${WORLD_ID}, ${cityId}, 'archon', now() - ${since}::interval - interval '2 days',
        now() - ${since}::interval - interval '1 day', now() - ${since}::interval, now() + ${until}::interval, now())
      returning *)
    insert into game.offices (world_id, city_id, office, house_id, election_id, starts_at, ends_at)
    select world_id, city_id, office, ${houseId}, id, voting_closes_at, term_ends_at from e`.execute(
    trx,
  );
  await sql`alter table game.elections enable trigger elections_guard`.execute(trx);
  await sql`alter table game.offices enable trigger offices_guard`.execute(trx);
}

/** Élection ouverte et décret au vote de la cité, posés une fois et réutilisés ensuite. */
async function scene(trx: Trx, { cityId, user, house, email, archonName }: Scene) {
  await sql`select pg_advisory_xact_lock(hashtext(${`e2e:city-scene:${cityId}`}))`.execute(trx);
  // Une élection ouverte au dépôt des candidatures (la base n'en admet qu'une par cité).
  await sql`insert into game.elections (world_id, city_id, office, candidacy_opens_at, voting_opens_at, voting_closes_at, term_ends_at)
    select ${WORLD_ID}, ${cityId}, 'archon', now() - interval '1 hour', now() + interval '1 year',
      now() + interval '1 year 1 day', now() + interval '1 year 30 days'
    where not exists (select 1 from game.elections
      where city_id = ${cityId} and office = 'archon' and tallied_at is null)`.execute(trx);
  // La maison de l'archonte de la scène : citoyenne de la cité, archonte en charge.
  await sql`insert into auth.users (id, email) values (${user}, ${email})
    on conflict do nothing`.execute(trx);
  await sql`insert into game.houses (id, world_id, user_id, name, blazon)
    values (${house}, ${WORLD_ID}, ${user}, ${archonName},
      '{"shape":"hoplon","tincture":"aegean","emblem":"owl"}') on conflict do nothing`.execute(trx);
  await sql`insert into game.citizenships (house_id, city_id) values (${house}, ${cityId})
    on conflict do nothing`.execute(trx);
  await naturalize(trx, house);
  // Elle est archonte en charge, sauf pendant la charge d'un jour d'un scénario d'archonte (#1101, #1415).
  const inCharge = (holder?: string) =>
    sql<{
      id: string;
    }>`select id from game.offices where city_id = ${cityId} and office = 'archon'
      and vacated_at is null and starts_at <= now() and now() < ends_at
      and (${holder ?? null}::uuid is null or house_id = ${holder ?? null})`.execute(trx);
  if ((await inCharge()).rows.length === 0) await archon(trx, cityId, house, '1 minute', '2 years');
  const office = async () => (await inCharge(house)).rows[0]?.id;
  // Un décret de taux au vote, dans les bornes et au quorum de la configuration en vigueur.
  const { config } = await createConfigLoader(trx).at(new Date());
  const decrees = config.decrees;
  const tax = decrees?.models.market_tax_rate;
  if (!decrees || !tax)
    throw new Error('decrees.models.market_tax_rate attendu dans la configuration');
  await sql`insert into game.decrees (world_id, city_id, model, params, office_id, proposed_by, voting_closes_at, quorum_bps)
    select ${WORLD_ID}, ${cityId}, 'market_tax_rate', ${JSON.stringify({ rateBps: tax.maxRateBps })}::jsonb,
      ${await office()}, ${house}, now() + interval '1 year', ${decrees.quorumBps}
    where not exists (select 1 from game.decrees where proposed_by = ${house}
      and status = 'proposed' and voting_closes_at > now() + interval '1 day')`.execute(trx);
}

/**
 * Pose la scène de Kallistè ; la maison nommée devient citoyenne, ou, pour un scénario « archonte », archonte en charge
 * pour un jour de la cité de `archonScenario`, où la maison est fondée : Kallistè et Acropole n'en sont pas touchés.
 */
export const setUpCity = (houseName: string, role: 'metic' | 'citizen' | 'archon') =>
  inTransaction(async (trx) => {
    await scene(trx, role === 'archon' ? ARCHON_SCENE : KALLISTE_SCENE);
    const house = (
      await sql<{ id: string }>`select id from game.houses where name = ${houseName}`.execute(trx)
    ).rows[0];
    if (!house) throw new Error(`Maison ${houseName} introuvable`);
    if (role !== 'metic') await naturalize(trx, house.id);
    if (role === 'archon') await archon(trx, ARCHON_SCENE.cityId, house.id, '0 seconds', '1 day');
  });

/**
 * Deux chroniques de Kallistè (#271), écrites comme par le moteur, sous le rôle de service et dans une
 * transaction : celle de la veille, réécrite par l'IA, et celle de l'avant-veille, de repli. Chacune suit une
 * clôture enregistrée de son jour, posée si elle manque. Rien n'est remplacé d'un passage à l'autre : une
 * chronique ne change plus une fois écrite. Sur une base gardée, celles d'un passage précédent (ou du moteur)
 * restent : la fonction rend donc les deux plus récentes de Kallistè, relues dans la même transaction, de la plus
 * récente à la plus ancienne.
 */
export const setUpChronicles = () =>
  inTransaction(async (trx) => {
    await sql`select pg_advisory_xact_lock(hashtext('e2e:city-chronicle'))`.execute(trx);
    const { id: versionId, config } = await createConfigLoader(trx).at(new Date());
    const { clock } = config;
    const latest = gameDayAt(new Date(), clock) - 1;
    const earlier = latest - 1;
    await sql`set local role oikos_service`.execute(trx);
    for (const [day, source, fr, en] of [
      [earlier, 'fallback', 'Avant-veille E2E : journée calme.', 'Day before E2E: a quiet day.'],
      [latest, 'ai', 'Veille E2E : la gazette.\n\nUn navire au port.', 'Eve E2E: the gazette.'],
    ] as const) {
      await sql`insert into game.daily_closes (world_id, game_day, close_at, config_version_id)
        values (${WORLD_ID}, ${day}, ${dailyCloseAt(day, clock)}, ${versionId})
        on conflict do nothing`.execute(trx);
      await sql`insert into game.chronicle_articles (world_id, city_id, game_day, facts, text_fr, text_en, source)
        values (${WORLD_ID}, ${KALLISTE_ID}, ${day}, '{}', ${fr}, ${en}, ${source})
        on conflict do nothing`.execute(trx);
    }
    const { rows } = await sql<{ game_day: number; text_fr: string; source: 'ai' | 'fallback' }>`
      select game_day, text_fr, source from game.chronicle_articles
      where city_id = ${KALLISTE_ID} order by game_day desc limit 2`.execute(trx);
    return rows;
  });

/** Texte de repli de l'oracle du jeu d'essai du temple, balisage compris : l'écran doit l'afficher tel quel. */
export const E2E_ORACLE = {
  fr: 'E2E : les épis se courbent sous un ciel <em>d’airain</em>.',
  en: 'E2E: the ears bow under a <em>brazen</em> sky.',
};

/**
 * Un événement à venir de Kallistè et son oracle de repli (#272), comme les planifie une clôture. L'événement est
 * rattaché à la clôture de la veille (clé `world_events_played_close`), posée si elle manque comme pour les
 * chroniques ; sa garde, qui veut une clôture pas encore enregistrée, est levée le temps de l'écriture : aucune
 * clôture future n'entre dans la base. Il commence dans cinq ans, à un jour de jeu lointain : il n'agit sur aucun
 * autre test, et une base gardée le réutilise d'un passage à l'autre.
 */
export const setUpOracle = () =>
  inTransaction(async (trx) => {
    await sql`select pg_advisory_xact_lock(hashtext('e2e:temple-oracle'))`.execute(trx);
    const known = await sql`select 1 from game.oracles where text_fr = ${E2E_ORACLE.fr}`.execute(
      trx,
    );
    if (known.rows.length > 0) return;
    const { id: versionId, config } = await createConfigLoader(trx).at(new Date());
    const day = gameDayAt(new Date(), config.clock) - 1;
    await sql`insert into game.daily_closes (world_id, game_day, close_at, config_version_id)
      values (${WORLD_ID}, ${day}, ${dailyCloseAt(day, config.clock)}, ${versionId})
      on conflict do nothing`.execute(trx);
    // Vérifiée tout de suite : une vérification différée en attente empêcherait de rétablir la garde.
    await sql`set constraints game.world_events_played_close immediate`.execute(trx);
    await sql`alter table game.world_events disable trigger world_events_guard`.execute(trx);
    const event = await sql<{ id: string }>`insert into game.world_events (world_id, model, city_id,
        planned_day, start_day, end_day, starts_at, ends_at, magnitude_bps, seed)
      values (${WORLD_ID}, 'drought', ${KALLISTE_ID}, ${day}, ${day + 1826}, ${day + 1827},
        now() + interval '5 years', now() + interval '5 years 1 day', 1000, ${'0'.repeat(64)})
      returning id`.execute(trx);
    await sql`alter table game.world_events enable trigger world_events_guard`.execute(trx);
    await sql`insert into game.oracles (world_id, event_id, text_fr, text_en)
      values (${WORLD_ID}, ${event.rows[0]?.id}, ${E2E_ORACLE.fr}, ${E2E_ORACLE.en})`.execute(trx);
  });

/** Maison d'un autre monde (#705) : sa fiche n'est pas lisible depuis le monde du seed, comme une maison inconnue. */
export const FOREIGN_HOUSE_ID = '01900000-0000-7000-8000-00000000e705';
export const setUpForeignHouse = () =>
  inTransaction(async (trx) => {
    const world = '01900000-0000-7000-8000-00000000e700';
    const city = '01900000-0000-7000-8000-00000000e701';
    const user = '01900000-0000-7000-8000-00000000e702';
    await sql`select pg_advisory_xact_lock(hashtext('e2e:foreign-house'))`.execute(trx);
    await sql`insert into game.worlds (id, slug, name) values (${world}, 'e2e-ailleurs', 'Ailleurs')
      on conflict do nothing`.execute(trx);
    await sql`insert into game.cities (id, world_id, slug, name) values (${city}, ${world}, 'ailleurs', 'Ailleurs')
      on conflict do nothing`.execute(trx);
    await sql`insert into auth.users (id, email) values (${user}, 'e2e-ailleurs@example.test')
      on conflict do nothing`.execute(trx);
    await sql`insert into game.houses (id, world_id, user_id, name, blazon)
      values (${FOREIGN_HOUSE_ID}, ${world}, ${user}, 'Maison Lointaine',
        '{"shape":"hoplon","tincture":"aegean","emblem":"owl"}') on conflict do nothing`.execute(
      trx,
    );
    await sql`insert into game.citizenships (house_id, city_id) values (${FOREIGN_HOUSE_ID}, ${city})
      on conflict do nothing`.execute(trx);
  });

/**
 * Palmarès d'une Olympiade passée (#749) : la maison s'y classe, titre de vainqueur compris, récompense nulle (aucune
 * écriture au grand livre). Un rang naît à la clôture qui conclut l'Olympiade : on pose donc la clôture du premier jour
 * de la suivante (déjà passée), et l'on lève les gardes de création le temps de la transaction, comme pour la charge
 * d'archonte. Le rang est le premier libre de la dernière Olympiade conclue : le palmarès garde ce que d'autres
 * passages y ont posé, qu'un rang pris ne peut plus changer. Rend le numéro affiché de l'Olympiade.
 */
export const setUpGamesResult = (houseName: string) =>
  inTransaction(async (trx) => {
    await sql`select pg_advisory_xact_lock(hashtext('e2e:games-result'))`.execute(trx);
    const { id: versionId, config } = await createConfigLoader(trx).at(new Date());
    const days = config.games?.olympiadDays;
    if (!days) throw new Error('la configuration doit avoir une section games');
    // Dernière Olympiade conclue dont un des dix rangs de l'épreuve est libre : les rangs pris ne changent plus.
    let olympiad = olympiadOfGameDay(gameDayAt(new Date(), config.clock), days) - 1;
    let rank = 11;
    for (; olympiad >= 0; olympiad -= 1) {
      const taken = await sql<{ next: number }>`select coalesce(max(rank), 0) + 1 as next
        from game.games_results
        where world_id = ${WORLD_ID} and olympiad = ${olympiad} and event = 'operating_result'`.execute(
        trx,
      );
      rank = taken.rows[0]?.next ?? 1;
      if (rank <= 10) break;
    }
    if (olympiad < 0) throw new Error('aucune Olympiade passée avec un rang libre');
    const { first, last } = olympiadGameDays(olympiad, days);
    const concluded = last + 1;
    await sql`set local role oikos_service`.execute(trx);
    await sql`insert into game.daily_closes (world_id, game_day, close_at, config_version_id)
      values (${WORLD_ID}, ${concluded}, ${dailyCloseAt(concluded, config.clock)}, ${versionId})
      on conflict do nothing`.execute(trx);
    await sql`reset role`.execute(trx);
    const house = await sql<{ id: string }>`select id from game.houses
      where world_id = ${WORLD_ID} and name = ${houseName}`.execute(trx);
    const houseId = house.rows[0]?.id;
    if (!houseId) throw new Error(`maison ${houseName} introuvable`);
    await sql`alter table game.games_results disable trigger games_results_guard`.execute(trx);
    await sql`alter table game.titles disable trigger titles_guard`.execute(trx);
    const result = await sql<{ id: string }>`insert into game.games_results
      (world_id, olympiad, first_day, last_day, concluded_day, event, rank, house_id, score, reward)
      values (${WORLD_ID}, ${olympiad}, ${first}, ${last}, ${concluded}, 'operating_result', ${rank},
        ${houseId}, 1, 0) returning id`.execute(trx);
    // La clé vers la clôture est différée : on la vérifie ici, sans quoi `enable trigger` échoue (événements en attente).
    await sql`set constraints game.games_results_played_close immediate`.execute(trx);
    await sql`insert into game.titles (world_id, result_id, title)
      values (${WORLD_ID}, ${result.rows[0]?.id ?? null}, 'victor')`.execute(trx);
    await sql`alter table game.games_results enable trigger games_results_guard`.execute(trx);
    await sql`alter table game.titles enable trigger titles_guard`.execute(trx);
    return { number: olympiad + 1, rank };
  });
