import type { DecreeProposal } from '@oikos/contracts';
import type { Db } from '@oikos/db';
import { sql } from 'kysely';
import { type CommandResult } from '../registry';
import { refuse } from './city-election';

/** Refus à la proposition pour chaque obstacle d'une déclaration (`game.conflict_obstacle`). */
const OBSTACLES: Record<string, [string, string]> = {
  target_inactive: ['CONFLICT_TARGET_NOT_FOUND', 'No such city or active league in this world.'],
  same_camp: ['SAME_CAMP', 'The city cannot declare a conflict on itself or on its own league.'],
  in_conflict: ['ALREADY_IN_CONFLICT', 'These camps are already opposed in a conflict under way.'],
};

/**
 * Contrôles d'un décret de conflit à sa proposition (6.5, #741), lus sans verrou : la clôture refait chacun au règlement et
 * rend caduc le décret que les conflits du moment ne permettent plus. Une déclaration vise une cité du monde ou une ligue
 * en activité, hors du camp de la cité, sans camps déjà opposés ; une paix vise un conflit en cours dont la cité est.
 */
export async function conflictRefusal(
  trx: Db,
  house: { world_id: string; city_id: string },
  decree: DecreeProposal,
): Promise<CommandResult<never> | null> {
  switch (decree.model) {
    case 'conflict_declare': {
      const city = 'targetCityId' in decree.params ? decree.params.targetCityId : null;
      const league = 'targetLeagueId' in decree.params ? decree.params.targetLeagueId : null;
      const { rows } = await sql<{ obstacle: string | null }>`
        select game.conflict_obstacle(${house.world_id}, ${house.city_id}, ${city}, ${league}) as obstacle`.execute(
        trx,
      );
      const refusal = OBSTACLES[rows[0]?.obstacle ?? ''];
      return refusal ? refuse(...refusal) : null;
    }
    case 'conflict_peace': {
      const side = await trx
        .selectFrom('game.conflicts as c')
        .leftJoin('game.conflict_sides as s', (join) =>
          join.onRef('s.conflict_id', '=', 'c.id').on('s.city_id', '=', house.city_id),
        )
        .select('s.side')
        .where('c.id', '=', decree.params.conflictId)
        .where('c.world_id', '=', house.world_id)
        .where('c.ended_at', 'is', null)
        .executeTakeFirst();
      if (!side)
        return refuse('CONFLICT_NOT_FOUND', 'No conflict under way under this identifier.');
      return side.side
        ? null
        : refuse('NOT_IN_CONFLICT', 'The city is in neither camp of this conflict.');
    }
    default:
      return null;
  }
}
