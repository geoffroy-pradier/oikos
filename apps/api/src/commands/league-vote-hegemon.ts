import {
  LEAGUE_VOTE_HEGEMON_ERROR_CODES,
  leagueVoteHegemonInputSchema,
  leagueVoteHegemonOutputSchema,
} from '@oikos/contracts';
import { defineCommand } from '../registry';
import { houseOf, refuse } from './city-election';

/**
 * Vote à l'élection de l'hégémon d'une ligue (docs/specs/06-cites-politique-communaute.md, 6.5 ; #739) : l'archonte en
 * charge d'une cité membre vote, au nom de sa cité, pour une cité membre, une fois par cité et par élection, pendant le
 * vote ; une cité sans archonte ne vote pas. Le vote est secret : ni la réponse ni l'événement ne nomment la cité
 * choisie. Chaque refus est d'abord vérifié ici, puis par la base, qui fait foi sous concurrence (garde des bulletins,
 * qui verrouille la charge puis l'élection en partage, et unicité) : ses refus reviennent sous le même code.
 */
const NOT_ARCHON = { code: 'NOT_ARCHON', message: 'Only the archon in office votes for the city.' };
const NOT_IN_LEAGUE = { code: 'NOT_IN_LEAGUE', message: 'The city is not a member of the league.' };
const CANDIDATE_NOT_IN_LEAGUE = {
  code: 'CANDIDATE_NOT_IN_LEAGUE',
  message: 'Only a member city of the league can be chosen.',
};
const VOTING_CLOSED = { code: 'VOTING_CLOSED', message: 'The vote is not open.' };
const ALREADY_VOTED = { code: 'ALREADY_VOTED', message: 'The city already voted.' };

export const leagueVoteHegemon = defineCommand({
  name: 'league.voteHegemon',
  input: leagueVoteHegemonInputSchema,
  output: leagueVoteHegemonOutputSchema,
  errors: LEAGUE_VOTE_HEGEMON_ERROR_CODES,
  errorByConstraint: {
    hegemon_ballots_one_per_city: ALREADY_VOTED,
    hegemon_ballots_voting_period: VOTING_CLOSED,
    hegemon_ballots_archon_only: NOT_ARCHON,
    hegemon_ballots_member_only: NOT_IN_LEAGUE,
    hegemon_ballots_candidate_member: CANDIDATE_NOT_IN_LEAGUE,
  },
  async handler({ trx, userId, emit, now }, input) {
    const house = await houseOf(trx, userId);
    if (!house) return refuse('HOUSE_NOT_FOUND', 'This account has no house.');
    const election = await trx
      .selectFrom('game.hegemon_elections')
      .select(['id', 'league_id', 'voting_opens_at', 'voting_closes_at', 'tallied_at'])
      .where('id', '=', input.electionId)
      .where('world_id', '=', house.world_id)
      .executeTakeFirst();
    if (!election) return refuse('HEGEMON_ELECTION_NOT_FOUND', 'Unknown hegemon election.');
    const office = await trx
      .selectFrom('game.offices')
      .select('id')
      .where('city_id', '=', house.city_id)
      .where('office', '=', 'archon')
      .where('house_id', '=', house.id)
      .where('starts_at', '<=', now)
      .where('ends_at', '>', now)
      .where('vacated_at', 'is', null)
      .executeTakeFirst();
    if (!office) return { ok: false, error: NOT_ARCHON };
    const member = (cityId: string) =>
      trx
        .selectFrom('game.league_members')
        .select('id')
        .where('league_id', '=', election.league_id)
        .where('city_id', '=', cityId)
        .where('left_at', 'is', null)
        .executeTakeFirst();
    if (!(await member(house.city_id))) return { ok: false, error: NOT_IN_LEAGUE };
    if (election.tallied_at || now < election.voting_opens_at || now >= election.voting_closes_at)
      return { ok: false, error: VOTING_CLOSED };
    if (!(await member(input.cityId))) return { ok: false, error: CANDIDATE_NOT_IN_LEAGUE };
    const voted = await trx
      .selectFrom('game.hegemon_ballots')
      .select('id')
      .where('election_id', '=', election.id)
      .where('city_id', '=', house.city_id)
      .executeTakeFirst();
    if (voted) return { ok: false, error: ALREADY_VOTED };
    const ballot = await trx
      .insertInto('game.hegemon_ballots')
      .values({
        election_id: election.id,
        world_id: house.world_id,
        city_id: house.city_id,
        office_id: office.id,
        candidate_city_id: input.cityId,
      })
      .returning('cast_at')
      .executeTakeFirstOrThrow();
    emit({
      type: 'HegemonBallotCast',
      payload: {
        electionId: election.id,
        leagueId: election.league_id,
        cityId: house.city_id,
        houseId: house.id,
      },
    });
    return {
      ok: true,
      data: {
        electionId: election.id,
        cityId: house.city_id,
        castAt: ballot.cast_at.toISOString(),
      },
    };
  },
});
