import { sql } from 'kysely';
import type { City } from './city';

/**
 * Jeux de l'Olympiade joués par le banc (#1188, 6.6) : l'étape `olympicGames` du moteur conclut l'Olympiade à la
 * première clôture qui la suit, et paie chaque rang récompensé par le robinet `faucet_games_rewards`. Le palmarès
 * (`game.games_results`), lu ici, est ce que le rapprochement oppose au grand livre : récompenses payées (au total, et à
 * chaque trésor de cité pour les épreuves de cités), rangs classés, et Olympiades conclues.
 */
export async function gamesBalance(city: City) {
  const { rows } = await sql<{
    city_id: string | null;
    ranks: string;
    paid: string;
  }>`select city_id, count(*) as ranks, coalesce(sum(reward), 0) as paid
    from game.games_results where world_id = ${city.worldId} group by city_id`.execute(city.db);
  const concluded = await sql<{ olympiads: string }>`select count(*) as olympiads
    from game.domain_events where type = 'GamesConcluded' and payload ->> 'worldId' = ${city.worldId}`.execute(
    city.db,
  );
  return {
    olympiads: Number(concluded.rows[0]?.olympiads ?? 0),
    ranks: rows.reduce((sum, row) => sum + Number(row.ranks), 0),
    total: rows.reduce((sum, row) => sum + Number(row.paid), 0),
    treasuries: new Map(
      rows.flatMap((row) => (row.city_id ? [[row.city_id, Number(row.paid)] as const] : [])),
    ),
  };
}
