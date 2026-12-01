import { z } from 'zod';

/**
 * Épreuves des Jeux de l'Olympiade (6.6), dans l'ordre où l'écran les montre ; une épreuve ajoutée par le
 * back-office sans traduction se montre après, par son identifiant.
 */
export const GAMES_EVENT_ORDER = [
  'operating_result',
  'sea_hours',
  'liturgy_spending',
  'festival_spending',
] as const;

const id = z.string().min(1);
const resultRow = z
  .object({
    olympiad: z.number().int(),
    first_day: z.number().int(),
    last_day: z.number().int(),
    event: id,
    rank: z.number().int().min(1),
    house_id: id.nullable(),
    city_id: id.nullable(),
    reward: z.number().int().min(0),
  })
  // Un rang est celui d'une maison ou d'une cité, jamais des deux ni d'aucune.
  .refine((row) => (row.house_id === null) !== (row.city_id === null));

/** Un rang du palmarès (vue `games_results`) : la maison ou la cité classée, sans score (6.6). */
export interface GamesRank {
  rank: number;
  houseId: string | null;
  cityId: string | null;
  reward: number;
}
export interface GamesEvent {
  event: string;
  ranks: GamesRank[];
}
export interface GamesOlympiad {
  olympiad: number;
  firstDay: number;
  lastDay: number;
  events: GamesEvent[];
}

const eventIndex = (event: string) => {
  const index = (GAMES_EVENT_ORDER as readonly string[]).indexOf(event);
  return index === -1 ? GAMES_EVENT_ORDER.length : index;
};

/**
 * Palmarès par Olympiade, la plus récente d'abord, puis par épreuve et par rang ; `null` si une ligne est
 * illisible (l'écran annonce un échec plutôt qu'un palmarès faux).
 */
export function parseGamesResults(rows: unknown): GamesOlympiad[] | null {
  const parsed = z.array(resultRow).safeParse(rows);
  if (!parsed.success) return null;
  const byOlympiad = new Map<number, GamesOlympiad>();
  for (const row of parsed.data) {
    const olympiad = byOlympiad.get(row.olympiad) ?? {
      olympiad: row.olympiad,
      firstDay: row.first_day,
      lastDay: row.last_day,
      events: [],
    };
    byOlympiad.set(row.olympiad, olympiad);
    let event = olympiad.events.find((e) => e.event === row.event);
    if (!event) olympiad.events.push((event = { event: row.event, ranks: [] }));
    event.ranks.push({
      rank: row.rank,
      houseId: row.house_id,
      cityId: row.city_id,
      reward: row.reward,
    });
  }
  return [...byOlympiad.values()]
    .sort((a, b) => b.olympiad - a.olympiad)
    .map((olympiad) => ({
      ...olympiad,
      events: olympiad.events
        .sort((a, b) => eventIndex(a.event) - eventIndex(b.event) || a.event.localeCompare(b.event))
        .map((event) => ({ ...event, ranks: event.ranks.sort((a, b) => a.rank - b.rank) })),
    }));
}

const houseNameRow = z.object({ id, name: z.string().min(1) });

/** Noms des maisons classées (vue `houses`), par identifiant ; `null` si une ligne est illisible. */
export function parseHouseNames(rows: unknown): Map<string, string> | null {
  const parsed = z.array(houseNameRow).safeParse(rows);
  return parsed.success ? new Map(parsed.data.map((row) => [row.id, row.name])) : null;
}

/** Maisons nommées par un palmarès, sans doublon : les seules que l'écran lit (#441). */
export function rankedHouseIds(olympiads: GamesOlympiad[]): string[] {
  const ids = new Set<string>();
  for (const o of olympiads)
    for (const e of o.events) for (const r of e.ranks) if (r.houseId) ids.add(r.houseId);
  return [...ids];
}
const titleRow = z.object({
  title: id,
  olympiad: z.number().int(),
  event: id,
  rank: z.number().int().min(1),
});
export interface HouseTitle {
  title: string;
  olympiad: number;
  event: string;
  rank: number;
}

/** Titres d'une maison (vue `titles`), le plus récent d'abord ; `null` si une ligne est illisible. */
export function parseTitles(rows: unknown): HouseTitle[] | null {
  const parsed = z.array(titleRow).safeParse(rows);
  if (!parsed.success) return null;
  return parsed.data
    .map((row) => ({ title: row.title, olympiad: row.olympiad, event: row.event, rank: row.rank }))
    .sort(
      (a, b) =>
        b.olympiad - a.olympiad || eventIndex(a.event) - eventIndex(b.event) || a.rank - b.rank,
    );
}
