import { hegemonElectedSchema } from '@oikos/contracts';
import { hegemonOutcome } from '@oikos/sim';
import { sql } from 'kysely';
import type { CloseStep } from '../close';

/**
 * Dépouillement de l'élection de l'hégémon (docs/specs/06-cites-politique-communaute.md, 6.5 ; #739) : chaque élection
 * du monde dont le vote est clos à l'instant de jeu de la clôture, juste après les décrets de ligue, avant l'entretien.
 * L'élection est d'abord verrouillée : un bulletin en cours, qui la tient en partage, est attendu puis compté, un
 * bulletin plus tardif est refusé par la base. Ne comptent que les bulletins des cités membres à cet instant, pour une
 * cité membre : une cité sortie ce jour, par un décret réglé juste avant, ne compte plus, ni comme votante ni comme
 * choisie. La cité seule en tête devient hégémon ; une égalité, sans bulletin comprise, garde l'hégémon du moment ; une
 * ligue dissoute n'élit personne. La base recompte et n'admet que cette issue, une seule fois : rejouée, l'étape ne
 * retrouve plus l'élection. Ni monnaie ni stock.
 */
export const hegemonTally: CloseStep = {
  name: 'hegemonTally',
  async run({ trx, worldId, closeAt, at }) {
    const summary = { tallied: 0, elected: 0, tied: 0, dissolved: 0 };
    const due = await trx
      .selectFrom('game.hegemon_elections')
      .select(['id', 'league_id', 'voting_closes_at', 'term_ends_at'])
      .where('world_id', '=', worldId)
      .where('tallied_at', 'is', null)
      .where('voting_closes_at', '<=', closeAt)
      .orderBy('voting_closes_at')
      .orderBy('id')
      .execute();
    for (const election of due) {
      at?.(`hegemon election ${election.id}`);
      const locked = await trx
        .selectFrom('game.hegemon_elections')
        .select('id')
        .where('id', '=', election.id)
        .where('tallied_at', 'is', null)
        .forUpdate()
        .executeTakeFirst();
      if (!locked) continue;
      const league = await trx
        .selectFrom('game.leagues')
        .select(['name', 'hegemon_city_id', 'dissolved_at'])
        .where('id', '=', election.league_id)
        .executeTakeFirstOrThrow();
      // Relu après le verrou : READ COMMITTED, chaque instruction voit les bulletins validés avant elle.
      const votes = (
        await sql<{
          city_id: string;
          votes: number;
        }>`select city_id, votes from game.hegemon_votes(${election.id}, now())`.execute(trx)
      ).rows;
      summary.tallied += 1;
      const decision = hegemonOutcome({
        votes: Object.fromEntries(votes.map((row) => [row.city_id, row.votes])),
        hegemonCityId: league.hegemon_city_id,
      });
      const tally = league.dissolved_at
        ? { outcome: 'dissolved' as const, hegemon_city_id: null }
        : { outcome: decision.outcome, hegemon_city_id: decision.cityId };
      await trx
        .updateTable('game.hegemon_elections')
        .set({ tallied_at: sql<Date>`now()`, ballots: decision.ballots, ...tally })
        .where('id', '=', election.id)
        .execute();
      if (league.dissolved_at) {
        summary.dissolved += 1;
        continue;
      }
      if (decision.cityId !== league.hegemon_city_id)
        await trx
          .updateTable('game.leagues')
          .set({ hegemon_city_id: decision.cityId })
          .where('id', '=', election.league_id)
          .execute();
      const event = hegemonElectedSchema.parse({
        type: 'HegemonElected',
        payload: {
          leagueId: election.league_id,
          name: league.name,
          electionId: election.id,
          outcome: decision.outcome,
          cityId: decision.cityId,
          previousCityId: league.hegemon_city_id,
          votes: decision.votes,
          ballots: decision.ballots,
          termStartsAt: election.voting_closes_at.toISOString(),
          termEndsAt: election.term_ends_at.toISOString(),
        },
      });
      await trx
        .insertInto('game.domain_events')
        .values({ command_id: null, type: event.type, payload: JSON.stringify(event.payload) })
        .execute();
      if (decision.outcome === 'elected') summary.elected += 1;
      else summary.tied += 1;
    }
    return summary;
  },
};
