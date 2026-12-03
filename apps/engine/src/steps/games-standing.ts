import { sql } from 'kysely';
import type { CloseStep } from '../close';

/**
 * Classement provisoire des Jeux de l'Olympiade (docs/specs/06-cites-politique-communaute.md, 6.6 ; #1270). Chaque
 * clôture écrit, par `game.write_games_standing`, le classement de l'Olympiade en cours sur ses jours déjà écoulés : rang
 * et nombre de concurrents de chaque maison ou cité classable, sans score, dans `game.games_standings`. Le premier jour
 * d'une Olympiade, il est vide. Sans section `games` ou sans épreuve ouverte, rien. Aucun verrou que celui de la
 * clôture du monde, que la fonction reprend : placée avant tout ce qui prend l'agora, l'étape lit les scores du monde
 * sans retenir les ordres. Elle ne touche ni monnaie ni stock.
 */
export const gamesStanding: CloseStep = {
  name: 'gamesStanding',
  async run({ trx, worldId, gameDay, config }) {
    const rules = config.games;
    if (!rules || rules.events.length === 0) return { standing: null };
    const { rows } = await sql<{
      written: number;
    }>`select game.write_games_standing(${worldId}::uuid, ${gameDay}::integer, ${rules.olympiadDays}::integer) as written`.execute(
      trx,
    );
    return { standing: rows[0]?.written ?? 0 };
  },
};
