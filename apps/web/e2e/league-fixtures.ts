import { sql } from 'kysely';
import { inTransaction, WORLD_ID } from './city-fixtures';
import { KALLISTE_ID } from './helpers';

/** Nom de la ligue du jeu d'essai (lettres, espaces et traits d'union seulement). */
export const LEAGUE_NAME = 'Ligue des Cyclades';
/** Scores du conflit fini du jeu d'essai : le camp de Kallistè (qui déclare) gagne. */
export const SCORES = { declarer: 1200, target: 900 };

/**
 * Jeu d'essai des ligues et des conflits (#743), dans le monde du seed, après la scène de l'onglet Cité (`setUpCity`),
 * dont il prend la charge d'archonte pour signer deux décrets appliqués : Kallistè fonde la ligue des Cyclades
 * (hégémon et seul membre), puis déclare un embargo à une autre cité, conflit déjà fini au terme de ses jours, résolu
 * par des scores. Aucun conflit en cours : un blocus ou un embargo vivant agirait sur les départs des autres tests,
 * qui partagent la base. Les gardes de la ligue, du conflit et de ses décrets sont levées le temps de la transaction,
 * comme pour la charge d'archonte ; une base gardée réutilise ce qui existe.
 */
export const setUpLeague = () =>
  inTransaction(async (trx) => {
    await sql`select pg_advisory_xact_lock(hashtext('e2e:league-scene'))`.execute(trx);
    const known = await sql`select 1 from game.leagues where world_id = ${WORLD_ID}
      and name = ${LEAGUE_NAME}`.execute(trx);
    if (known.rows.length > 0) return;
    const office = (
      await sql<{ id: string; house_id: string }>`select id, house_id from game.offices
        where city_id = ${KALLISTE_ID} and office = 'archon' order by starts_at desc limit 1`.execute(
        trx,
      )
    ).rows[0];
    const other = (
      await sql<{ id: string }>`select id from game.cities
        where world_id = ${WORLD_ID} and id <> ${KALLISTE_ID} order by id limit 1`.execute(trx)
    ).rows[0];
    if (!office || !other) throw new Error("la scène de l'onglet Cité doit précéder la ligue");
    const tables = [
      'decrees',
      'leagues',
      'league_members',
      'conflicts',
      'conflict_sides',
      'conflict_resolutions',
    ];
    for (const table of tables)
      await sql`alter table ${sql.table(`game.${table}`)} disable trigger user`.execute(trx);
    const decree = async (model: string, params: object) =>
      (
        await sql<{
          id: string;
        }>`insert into game.decrees (world_id, city_id, model, params, office_id,
            proposed_by, status, voting_closes_at, quorum_bps, tallied_at, electorate, votes_for, votes_against,
            applied_at)
          values (${WORLD_ID}, ${KALLISTE_ID}, ${model}, ${JSON.stringify(params)}::jsonb, ${office.id},
            ${office.house_id}, 'applied', now() + interval '1 hour', 2000, now(), 1, 1, 0, now())
          returning id`.execute(trx)
      ).rows[0]?.id;
    const founding = await decree('league_found', { name: LEAGUE_NAME });
    const declaration = await decree('conflict_declare', {
      kind: 'embargo',
      targetCityId: other.id,
    });
    const league = (
      await sql<{
        id: string;
      }>`insert into game.leagues (world_id, name, hegemon_city_id, founding_decree_id)
        values (${WORLD_ID}, ${LEAGUE_NAME}, ${KALLISTE_ID}, ${founding}) returning id`.execute(trx)
    ).rows[0]?.id;
    await sql`insert into game.league_members (league_id, world_id, city_id, entry_decree_id)
      values (${league}, ${WORLD_ID}, ${KALLISTE_ID}, ${founding})`.execute(trx);
    const conflict = (
      await sql<{ id: string }>`insert into game.conflicts (world_id, kind, declaration_decree_id,
          declaring_city_id, declaring_league_id, target_city_id, effect_bps, start_day, end_day, ended_at,
          ended_day, outcome)
        values (${WORLD_ID}, 'embargo', ${declaration}, ${KALLISTE_ID}, ${league}, ${other.id}, 2500, 1, 6,
          now(), 6, 'expired') returning id`.execute(trx)
    ).rows[0]?.id;
    await sql`insert into game.conflict_sides (conflict_id, world_id, city_id, side) values
      (${conflict}, ${WORLD_ID}, ${KALLISTE_ID}, 'declarer'), (${conflict}, ${WORLD_ID}, ${other.id}, 'target')`.execute(
      trx,
    );
    await sql`insert into game.conflict_resolutions (conflict_id, world_id, outcome, resolved_day, declarer_score,
        target_score, winner_side, tribute_share_bps, tribute_oboles)
      values (${conflict}, ${WORLD_ID}, 'expired', 6, ${SCORES.declarer}, ${SCORES.target}, 'declarer', 0, 0)`.execute(
      trx,
    );
    for (const table of tables)
      await sql`alter table ${sql.table(`game.${table}`)} enable trigger user`.execute(trx);
  });
