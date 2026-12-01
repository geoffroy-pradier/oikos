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
