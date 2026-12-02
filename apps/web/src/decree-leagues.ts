import { z } from 'zod';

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

/** Paramètres saisis d'un décret de ligue (champs `name` et `league` du formulaire), avant le jugement des schémas. */
export function leagueParams(model: string, fields: Record<string, string | undefined>): unknown {
  if (model === 'league_found') return { name: (fields['name'] ?? '').trim() };
  if (model === 'league_join') return { leagueId: fields['league'] ?? '' };
  return {};
}
