const BPS = 10_000;

/**
 * Quota quotidien d'un usage d'IA pour une maison (8.4) : relevé de `raiseBps` points de base quand son compte est Mécène
 * (9, #752), arrondi à l'unité inférieure, jamais abaissé. Sans réglage (version de configuration d'avant #752), ou sans
 * droit en cours, le quota est inchangé. Le plafond mensuel de l'usage n'en dépend pas.
 */
export function aiDailyQuota(quota: number, patron: boolean, raiseBps: number | undefined): number {
  if (!Number.isSafeInteger(quota) || quota < 0) throw new RangeError(`Invalid quota ${quota}`);
  if (raiseBps !== undefined && (!Number.isSafeInteger(raiseBps) || raiseBps < BPS))
    throw new RangeError(`Invalid raise ${raiseBps}`);
  if (!patron || raiseBps === undefined) return quota;
  return Number((BigInt(quota) * BigInt(raiseBps)) / BigInt(BPS));
}
