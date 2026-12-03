/**
 * Règles de sécurité du back-office (docs/specs/15-back-office-olympe.md, 15.4). Comme `AGE_RULES`, elles ne sont ni
 * versionnées en base ni réglables par Olympe : une version publiée ne desserre pas la garde qui la contrôle.
 */
export const OLYMPE_RULES = Object.freeze({
  /**
   * Jours pendant lesquels une version publiée après celle en vigueur, et pas programmée, ouvre le rachat d'un bien
   * qu'elle retire (`admin.buyBackGood`, #1455). Au-delà, elle ne le rouvre plus, même si des joueurs reprennent du bien.
   */
  buybackVersionDays: 7,
});
