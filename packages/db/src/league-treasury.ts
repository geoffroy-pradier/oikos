import { sql, type Kysely } from 'kysely';

/** Trésor commun d'une ligue (docs/specs/06-cites-politique-communaute.md, 6.5 ; #738) : son compte et son solde. */
export interface LeagueTreasury {
  accountId: string;
  balance: bigint;
}

/**
 * Verrouille le trésor d'une ligue et le rend ; `null` pour une ligue inconnue. Le service ne voit pas ces comptes dans
 * `game.accounts` (migration 600) : il les prend par cette fonction de la base, après les trésors des cités.
 */
export async function lockLeagueTreasury<T>(
  db: Kysely<T>,
  leagueId: string,
): Promise<LeagueTreasury | null> {
  const { rows } = await sql<{ account_id: string; balance: string }>`
    select account_id, balance from game.lock_league_treasury(${leagueId}::uuid)`.execute(db);
  const [row] = rows;
  return row ? { accountId: row.account_id, balance: BigInt(row.balance) } : null;
}

/** Ce qui empêche une contribution de ligue à un conflit (#1230), dans l'ordre où la proposition et la clôture le disent. */
export type LeagueConflictObstacle =
  'league_inactive' | 'not_hegemon' | 'conflict_inactive' | 'not_in_conflict';

/**
 * Contribution du trésor d'une ligue à un conflit (6.5, #1230) : la ligue est en activité dans le monde, la cité en est
 * l'hégémon, le conflit est en cours dans le monde, la ligue y est entrée à sa déclaration (ligue de la cité qui déclare
 * ou de la cible) et la cité hégémon est elle-même dans ce camp. Rend le camp, ou le premier obstacle. Lu sans verrou :
 * la proposition le lit pour refuser, la clôture le relit sous les siens pour régler, et la base fait foi.
 */
export async function leagueConflictCamp<T>(
  db: Kysely<T>,
  at: { worldId: string; cityId: string; leagueId: string; conflictId: string },
): Promise<{ side: 'declarer' | 'target' } | { obstacle: LeagueConflictObstacle }> {
  const { rows } = await sql<{
    hegemon_city_id: string | null;
    declaring_league_id: string | null;
    target_league_id: string | null;
    in_progress: boolean;
    city_side: 'declarer' | 'target' | null;
  }>`
    select (select l.hegemon_city_id from game.leagues l
            where l.id = ${at.leagueId}::uuid and l.world_id = ${at.worldId}::uuid and l.dissolved_at is null)
             as hegemon_city_id,
           c.declaring_league_id, c.target_league_id, c.id is not null as in_progress,
           (select s.side from game.conflict_sides s where s.conflict_id = c.id and s.city_id = ${at.cityId}::uuid)
             as city_side
    from (select 1) one
    left join game.conflicts c
      on c.id = ${at.conflictId}::uuid and c.world_id = ${at.worldId}::uuid and c.ended_at is null`.execute(
    db,
  );
  const row = rows[0];
  if (!row?.hegemon_city_id) return { obstacle: 'league_inactive' };
  if (row.hegemon_city_id !== at.cityId) return { obstacle: 'not_hegemon' };
  if (!row.in_progress) return { obstacle: 'conflict_inactive' };
  const side =
    row.declaring_league_id === at.leagueId
      ? 'declarer'
      : row.target_league_id === at.leagueId
        ? 'target'
        : null;
  return side && row.city_side === side ? { side } : { obstacle: 'not_in_conflict' };
}

/** Solde du trésor d'une ligue, lu sans verrou (`game.league_vaults`) ; `null` pour une ligue sans trésor. */
export async function leagueTreasuryBalance<T>(
  db: Kysely<T>,
  leagueId: string,
): Promise<bigint | null> {
  const { rows } = await sql<{ balance: string }>`
    select balance from game.league_vaults() where league_id = ${leagueId}::uuid`.execute(db);
  const [row] = rows;
  return row ? BigInt(row.balance) : null;
}
