import { dailyCloseAt, gameDayAt, hegemonTermStartDay } from '@oikos/sim';
import type { CloseStep } from '../close';

/**
 * Ouverture de l'élection de l'hégémon (6.5, #739), après le dépouillement : pour chaque ligue en activité du monde sans
 * élection en cours, celle du mandat suivant, aux jours que donne `hegemonTermStartDay` (mandats enchaînés ; le premier
 * `hegemonTermDays` jours après cette clôture ; un vote manqué rouvert entier). Le calendrier, en instants de clôture,
 * est fixé à l'ouverture : une configuration publiée ensuite ne le change pas. La base n'admet qu'une élection ouverte
 * par ligue : rejouée, l'étape n'en ouvre pas une seconde. Sans `leagues.hegemonTermDays`, rien ne s'ouvre.
 */
export const hegemonOpening: CloseStep = {
  name: 'hegemonOpening',
  async run({ trx, worldId, gameDay, config, at }) {
    const summary = { opened: 0 };
    const termDays = config.leagues?.hegemonTermDays;
    const votingDays = config.leagues?.hegemonVotingDays;
    if (termDays === undefined || votingDays === undefined) return summary;
    const leagues = await trx
      .selectFrom('game.leagues')
      .select('id')
      .where('world_id', '=', worldId)
      .where('dissolved_at', 'is', null)
      .orderBy('id')
      .execute();
    for (const { id: leagueId } of leagues) {
      at?.(`league ${leagueId}`);
      const last = await trx
        .selectFrom('game.hegemon_elections')
        .select(['term_ends_at', 'tallied_at'])
        .where('league_id', '=', leagueId)
        .orderBy('voting_closes_at', 'desc')
        .limit(1)
        .executeTakeFirst();
      if (last && last.tallied_at === null) continue;
      const start = hegemonTermStartDay({
        gameDay,
        previousTermEndDay: last ? gameDayAt(last.term_ends_at, config.clock) : null,
        termDays,
        votingDays,
      });
      await trx
        .insertInto('game.hegemon_elections')
        .values({
          world_id: worldId,
          league_id: leagueId,
          voting_opens_at: dailyCloseAt(start - votingDays, config.clock),
          voting_closes_at: dailyCloseAt(start, config.clock),
          term_ends_at: dailyCloseAt(start + termDays, config.clock),
        })
        .execute();
      summary.opened += 1;
    }
    return summary;
  },
};
