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
