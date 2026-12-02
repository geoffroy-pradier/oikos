import { z } from 'zod';

const id = z.string().min(1);
const count = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const bps = z.number().int().min(0).max(10_000);
const at = z.string().transform((value, ctx) => {
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) ctx.addIssue({ code: 'custom', message: 'not an instant' });
  return ms;
});

/** Appartenance d'une cité à une ligue (vue `league_members`) ; `leftAt` nul : la cité y est encore (6.5). */
export interface LeagueMember {
  leagueId: string;
  cityId: string;
  joinedAt: number;
  leftAt: number | null;
}

const memberRow = z.object({
  league_id: id,
  city_id: id,
  joined_at: at,
  left_at: at.nullable(),
});

/** Membres lus ; `null` si une ligne est illisible. */
export function parseLeagueMembers(rows: unknown): LeagueMember[] | null {
  const parsed = z.array(memberRow).safeParse(rows);
  if (!parsed.success) return null;
  return parsed.data.map((row) => ({
    leagueId: row.league_id,
    cityId: row.city_id,
    joinedAt: row.joined_at,
    leftAt: row.left_at,
  }));
}

/** Membres présents, les plus anciens d'abord, à égalité par identifiant de cité (6.5). */
export const activeMembers = (members: readonly LeagueMember[]) =>
  members
    .filter((member) => member.leftAt === null)
    .sort((a, b) => a.joinedAt - b.joinedAt || a.cityId.localeCompare(b.cityId));

export interface League {
  id: string;
  name: string;
  hegemonCityId: string;
}

const leagueRow = z.object({
  id,
  name: z.string().min(1),
  hegemon_city_id: id,
});

/** La ligue d'un identifiant (vue `leagues`) ; `undefined` si la vue n'en rend pas, `null` si illisible. */
export function parseLeague(rows: unknown, leagueId: string): League | null | undefined {
  const parsed = z.array(leagueRow).safeParse(rows);
  if (!parsed.success) return null;
  const row = parsed.data.find((league) => league.id === leagueId);
  return (
    row && {
      id: row.id,
      name: row.name,
      hegemonCityId: row.hegemon_city_id,
    }
  );
}

/** Solde du trésor d'une ligue (`league_treasury`) : nul sans ligne. */
export function parseLeagueBalance(rows: unknown, leagueId: string): number | null {
  const parsed = z.array(z.object({ league_id: id, balance: count })).safeParse(rows);
  if (!parsed.success) return null;
  return parsed.data.find((row) => row.league_id === leagueId)?.balance ?? 0;
}

/** Remise du droit de port entre cités membres (`city_rates`, 5.6). */
export function parseLeagueDiscount(rows: unknown, cityId: string): number | null {
  const parsed = z
    .array(z.object({ city_id: id, port_dues_discount_bps: bps.nullable() }))
    .safeParse(rows);
  if (!parsed.success) return null;
  return parsed.data.find((row) => row.city_id === cityId)?.port_dues_discount_bps ?? 0;
}
/** Élection de l'hégémon (vue `hegemon_elections`, 6.5). `outcome` : `elected`, `tie` ou `dissolved` une fois dépouillée. */
export interface HegemonElection {
  id: string;
  votingOpensAt: number;
  votingClosesAt: number;
  termEndsAt: number;
  talliedAt: number | null;
  outcome: string | null;
  hegemonCityId: string | null;
}

export type HegemonPhase = 'waiting' | 'voting' | 'counting';

const electionRow = z.object({
  id,
  voting_opens_at: at,
  voting_closes_at: at,
  term_ends_at: at,
  tallied_at: at.nullable(),
  outcome: z.string().nullable(),
  hegemon_city_id: id.nullable(),
});

/** Élections, les plus récentes d'abord (par fin de mandat) ; `null` si une ligne est illisible. */
export function parseHegemonElections(rows: unknown): HegemonElection[] | null {
  const parsed = z.array(electionRow).safeParse(rows);
  if (!parsed.success) return null;
  return parsed.data
    .map((row) => ({
      id: row.id,
      votingOpensAt: row.voting_opens_at,
      votingClosesAt: row.voting_closes_at,
      termEndsAt: row.term_ends_at,
      talliedAt: row.tallied_at,
      outcome: row.outcome,
      hegemonCityId: row.hegemon_city_id,
    }))
    .sort((a, b) => b.termEndsAt - a.termEndsAt);
}

export function hegemonPhase(election: HegemonElection, now: number): HegemonPhase {
  if (now < election.votingOpensAt) return 'waiting';
  return now < election.votingClosesAt ? 'voting' : 'counting';
}

/** Voix de chaque cité choisie (`hegemon_election_results`), les plus nombreuses d'abord. */
export function parseHegemonVotes(
  rows: unknown,
  electionId: string,
): { cityId: string; votes: number }[] | null {
  const parsed = z.array(z.object({ election_id: id, city_id: id, votes: count })).safeParse(rows);
  if (!parsed.success) return null;
  return parsed.data
    .filter((row) => row.election_id === electionId)
    .map((row) => ({ cityId: row.city_id, votes: row.votes }))
    .sort((a, b) => b.votes - a.votes || a.cityId.localeCompare(b.cityId));
}

/** Élections où la cité a voté (`my_city_hegemon_ballots`), jamais pour qui. */
export function parseCityBallots(rows: unknown, cityId: string): Set<string> | null {
  const parsed = z.array(z.object({ election_id: id, city_id: id })).safeParse(rows);
  if (!parsed.success) return null;
  return new Set(parsed.data.filter((row) => row.city_id === cityId).map((row) => row.election_id));
}
