import {
  decreeProposedSchema,
  electionVotingOpenedSchema,
  ostracismOpenedSchema,
} from '@oikos/contracts';
import type { Db } from '@oikos/db';
import { sql } from 'kysely';
import { source, type Recipient, type Source } from './sources';

type VoteKind = 'decree' | 'ostracism' | 'election' | 'hegemon';

/**
 * Les citoyens de la cité, maisons de joueur, au moment du passage : ceux qui votent un décret, un ostracisme ou
 * l'archonte. Une maison exclue (`except`, celle qui propose) n'est pas prévenue de son propre vote.
 */
async function citizens(trx: Db, cityId: string, kind: VoteKind, except?: string) {
  const rows = await trx
    .selectFrom('game.citizenships as z')
    .innerJoin('game.houses as h', 'h.id', 'z.house_id')
    .innerJoin('game.cities as c', 'c.id', 'z.city_id')
    .select(['h.user_id', 'c.slug'])
    .where('z.city_id', '=', cityId)
    .where('z.status', '=', 'citizen')
    .where('h.id', '<>', except ?? '00000000-0000-0000-0000-000000000000')
    .orderBy('h.id')
    .execute();
  return rows.flatMap(({ user_id: userId, slug }): Recipient[] =>
    userId ? [{ userId, params: { kind, city: slug } }] : [],
  );
}

/**
 * Les archontes en charge des cités encore membres de la ligue, au moment du passage : chacun vote pour sa cité à
 * l'élection de l'hégémon. Une cité sans archonte ne vote pas.
 */
async function leagueArchons(trx: Db, leagueId: string) {
  const rows = await trx
    .selectFrom('game.league_members as m')
    .innerJoin('game.offices as o', 'o.city_id', 'm.city_id')
    .innerJoin('game.houses as h', 'h.id', 'o.house_id')
    .innerJoin('game.cities as c', 'c.id', 'm.city_id')
    .select(['h.user_id', 'c.slug'])
    .where('m.league_id', '=', leagueId)
    .where('m.left_at', 'is', null)
    .where('o.office', '=', 'archon')
    .where('o.vacated_at', 'is', null)
    .where('o.starts_at', '<=', sql<Date>`now()`)
    .where('o.ends_at', '>', sql<Date>`now()`)
    .orderBy('h.id')
    .execute();
  return rows.flatMap(({ user_id: userId, slug }): Recipient[] =>
    userId ? [{ userId, params: { kind: 'hegemon', city: slug } }] : [],
  );
}

/** Votes ouverts (#759) : décret, ostracisme, élection de l'archonte ou de l'hégémon ; un seul type de notification. */
export const VOTE_SOURCES: Record<string, Source> = {
  DecreeProposed: source('vote_opened', decreeProposedSchema, (trx, payload) =>
    citizens(trx, payload.cityId, 'decree', payload.houseId),
  ),
  OstracismOpened: source('vote_opened', ostracismOpenedSchema, (trx, payload) =>
    citizens(trx, payload.cityId, 'ostracism'),
  ),
  ElectionVotingOpened: source('vote_opened', electionVotingOpenedSchema, (trx, payload) =>
    payload.office === 'archon'
      ? citizens(trx, payload.cityId, 'election')
      : leagueArchons(trx, payload.leagueId),
  ),
};
