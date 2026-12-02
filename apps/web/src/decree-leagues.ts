import { z } from 'zod';
import { activeMembers, parseLeagueMembers } from './leagues';

/** Ligues d'un monde que le formulaire de décret propose (vue `leagues`) : en activité, par nom. */
export function parseOpenLeagues(rows: unknown): { id: string; name: string }[] | null {
  const parsed = z
    .array(
      z.object({
        id: z.string().min(1),
        name: z.string().min(1),
        dissolved_at: z.string().nullable(),
      }),
    )
    .safeParse(rows);
  if (!parsed.success) return null;
  return parsed.data
    .filter((league) => league.dissolved_at === null)
    .map(({ id, name }) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Ligue de la cité (vue `league_members`) : celle où elle est encore, `undefined` hors de toute ligue. */
export function ownLeagueId(rows: unknown): string | null | undefined {
  const members = parseLeagueMembers(rows);
  return members && activeMembers(members)[0]?.leagueId;
}

/**
 * Demandes d'entrée à la ligue de la cité (décrets `league_join` appliqués, vue `decrees`) : celle d'une autre cité qui
 * n'est pas déjà membre de la ligue (`members`), la plus récente d'abord. L'API écarte une demande dépassée (6.5).
 */
export function parseJoinRequests(
  rows: unknown,
  leagueId: string,
  cityId: string,
  members: ReadonlySet<string>,
): { id: string; cityId: string }[] | null {
  const parsed = z
    .array(
      z.object({
        id: z.string().min(1),
        city_id: z.string().min(1),
        params: z.unknown(),
        proposed_at: z.string(),
      }),
    )
    .safeParse(rows);
  if (!parsed.success) return null;
  return parsed.data
    .filter(
      (row) =>
        row.city_id !== cityId &&
        !members.has(row.city_id) &&
        z.looseObject({ leagueId: z.literal(leagueId) }).safeParse(row.params).success,
    )
    .sort((a, b) => Date.parse(b.proposed_at) - Date.parse(a.proposed_at))
    .map(({ id, city_id }) => ({ id, cityId: city_id }));
}

/** Paramètres saisis d'un décret de ligue (champs `name` et `league` du formulaire), avant le jugement des schémas. */
export function leagueParams(model: string, fields: Record<string, string | undefined>): unknown {
  if (model === 'league_admit') return { joinDecreeId: fields['request'] ?? '' };
  if (model === 'league_found') return { name: (fields['name'] ?? '').trim() };
  if (model === 'league_join') return { leagueId: fields['league'] ?? '' };
  return {};
}
