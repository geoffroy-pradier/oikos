import { z } from 'zod';

const id = z.string().min(1);
const count = z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER);

/** Mots du palier d'Hybris, du plus bas au plus haut (clés de `hubris.tier.*`) : un palier plus haut se lit au dernier. */
export const TIER_WORDS = ['calm', 'noticed', 'proud', 'excessive', 'condemned'] as const;

/**
 * Palier d'Hybris de la maison (vue `my_hubris_tier`, 7.2) ; zéro sans ligne. Jamais la jauge : la vue ne la rend pas.
 * `null` si une ligne est illisible.
 */
export function parseHubrisTier(rows: unknown, houseId: string): number | null {
  const parsed = z.array(z.object({ house_id: id, tier: count })).safeParse(rows);
  if (!parsed.success) return null;
  return parsed.data.find((row) => row.house_id === houseId)?.tier ?? 0;
}

/** Mot du palier : celui du rang, ou le dernier au-delà. */
export const tierWord = (tier: number) =>
  TIER_WORDS[Math.min(tier, TIER_WORDS.length - 1)] ?? 'calm';

const omenRow = z.object({
  id,
  house_id: id,
  text_fr: z.string(),
  text_en: z.string(),
  omen_day: z.number().int(),
  due_day: z.number().int(),
  outcome: z.enum(['struck', 'averted']).nullable(),
  /** Rendu seulement une fois la sanction réglée. */
  model: z.string().nullable(),
  oboles: count.nullable(),
  good_id: id.nullable(),
  quantity: count.nullable(),
  resumes_at: z.iso
    .datetime({ offset: true })
    .transform((value) => Date.parse(value))
    .nullable(),
});
export type Omen = z.infer<typeof omenRow>;

/** Colonnes lues de `my_omens`. */
export const OMEN_COLUMNS =
  'id, house_id, text_fr, text_en, omen_day, due_day, outcome, model, oboles, good_id, quantity, resumes_at';

/**
 * Présages de la maison (vue `my_omens`), du plus récent au plus ancien ; `null` si une ligne est illisible.
 */
export function parseOmens(rows: unknown, houseId: string): Omen[] | null {
  const parsed = z.array(omenRow).safeParse(rows);
  if (!parsed.success) return null;
  return parsed.data
    .filter((row) => row.house_id === houseId)
    .sort((a, b) => b.omen_day - a.omen_day || a.id.localeCompare(b.id));
}

const desertionRow = z.object({
  house_id: id,
  site_id: id.nullable(),
  outcome: z.enum(['struck', 'averted']).nullable(),
  resumes_at: omenRow.shape.resumes_at,
});
/** Colonnes de `my_omens` qui disent les ateliers désertés. */
export const DESERTION_COLUMNS = 'id, house_id, site_id, outcome, resumes_at';

/**
 * Instant de reprise de chaque atelier que Némésis a fait déserter (7.2, #735), par site, en millisecondes : jusque-là,
 * la base refuse sa relance (`SITE_DESERTED`). Seules les sanctions tombées qui nomment un site et un instant comptent ;
 * `null` si une ligne est illisible.
 */
export function parseDesertions(rows: unknown, houseId: string): Map<string, number> | null {
  const parsed = z.array(desertionRow).safeParse(rows);
  if (!parsed.success) return null;
  const resumes = new Map<string, number>();
  for (const row of parsed.data)
    if (row.house_id === houseId && row.outcome === 'struck' && row.site_id && row.resumes_at)
      resumes.set(row.site_id, Math.max(row.resumes_at, resumes.get(row.site_id) ?? 0));
  return resumes;
}

/** Présage en attente (sans issue) : au plus un par maison. */
export const pendingOmen = (omens: readonly Omen[]) => omens.find((omen) => omen.outcome === null);

/** Présages réglés, du plus récent au plus ancien. */
export const settledOmens = (omens: readonly Omen[]) =>
  omens.filter((omen) => omen.outcome !== null);
