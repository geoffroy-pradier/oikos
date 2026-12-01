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
