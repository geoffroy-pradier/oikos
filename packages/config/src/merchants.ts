import { z } from 'zod';

/**
 * Marchands PNJ en escale (docs/specs/08-ia.md, 8.1 ; 07-dieux-faveur-evenements.md, 7.4 ; 05-economie.md, 5.5 ;
 * #744). Un modèle est un marchand étranger : chaque jour planifié, la clôture tire s'il fait escale, dans quelle
 * cité, pour combien de jours, et la quantité et le prix affiché de chacune de ses offres. Une offre porte un bien et
 * un sens, vu du marchand : `buy`, il achète aux maisons (robinet, le bien quitte l'Archipel) ; `sell`, il leur vend
 * (puits, le bien y entre). Son prix affiché est un écart au prix de référence du bien, en points de base.
 * Jamais lue par les joueurs : ils voient les escales en cours, pas leurs lois.
 */
export const MERCHANT_OFFER_SIDES = ['buy', 'sell'] as const;
export type MerchantOfferSide = (typeof MERCHANT_OFFER_SIDES)[number];

const id = z.string().regex(/^[a-z][a-z0-9_]{1,31}$/);
const days = z.number().int().min(1).max(30);
const quantity = z.number().int().min(1).max(1_000_000);
/** Écart du prix affiché au prix de référence, en points de base : de 1 % à dix fois la référence. */
const priceBps = z.number().int().min(100).max(100_000);

const offerSchema = z.strictObject({
  goodId: id,
  side: z.enum(MERCHANT_OFFER_SIDES),
  /** Quantité offerte, tirée entre ces bornes comprises. */
  minQuantity: quantity,
  maxQuantity: quantity,
  /** Prix affiché, tiré entre ces écarts compris (10 000 : le prix de référence). */
  minPriceBps: priceBps,
  maxPriceBps: priceBps,
});

const modelSchema = z.strictObject({
  /** Probabilité d'escale, tirée une fois par jour de jeu planifié, en points de base. */
  probabilityBps: z.number().int().min(0).max(10_000),
  /** Durée de l'escale, tirée entre ces bornes, en jours de jeu pleins, comprises. */
  minDays: days,
  maxDays: days,
  offers: z.array(offerSchema).min(1).max(20),
});

/**
 * Négociation (docs/specs/08-ia.md, 8.1 et 8.2 ; #745) : la marge de concession d'un marchand envers une maison, en
 * points de base de son prix affiché, calculée hors modèle par `merchantTerms` (`@oikos/sim`). Elle part de
 * `baseConcessionBps` pour une maison de Timè nulle qu'il n'a jamais vue abandonner, gagne
 * `honorConcessionBpsPer1000` par mille points de Timè (en perd autant pour une Timè négative), perd
 * `abandonPenaltyBps` par négociation abandonnée dont il se souvient, et reste entre zéro et `maxConcessionBps`. Une
 * maison fait au plus `roundsPerDay` contre-offres par offre et par jour de jeu. Absente : pas de contre-offre.
 */
const concessionBps = z.number().int().min(0).max(5_000);
export const merchantNegotiationSchema = z.strictObject({
  roundsPerDay: z.number().int().min(1).max(10),
  baseConcessionBps: concessionBps,
  honorConcessionBpsPer1000: concessionBps,
  abandonPenaltyBps: concessionBps,
  maxConcessionBps: concessionBps,
});
export type MerchantNegotiation = z.infer<typeof merchantNegotiationSchema>;

export const merchantsSchema = z.strictObject({
  /**
   * Délai de planification : la clôture qui ouvre le jour J planifie les escales qui commencent au jour J + ce délai,
   * comme les événements du monde (7.4). Au moins un jour : la garde de la base n'admet qu'une escale planifiée avant
   * son début. Les joueurs ne la lisent qu'en escale (12), pas avant.
   */
  planningLeadDays: z.number().int().min(1).max(30),
  /** Modèles d'escale par identifiant de marchand, au plus vingt. */
  models: z
    .record(id, modelSchema)
    .refine((models) => Object.keys(models).length <= 20, { message: 'at most 20 merchants' }),
  /** Contre-offre (#745) ; absente dans une version publiée avant elle. */
  negotiation: merchantNegotiationSchema.optional(),
});
export type Merchants = z.infer<typeof merchantsSchema>;

/**
 * Contrôles qui demandent plusieurs champs ou le reste de la configuration : chaque minimum au plus égal à son
 * maximum, des biens connus, chaque bien une fois par sens dans un modèle, un montant d'offre (prix affiché le plus
 * haut × quantité la plus haute) qui reste un entier sûr, pour chaque bien, chaque écart de vente le plus bas
 * strictement au-dessus de l'écart d'achat le plus haut de tous les marchands, et une concession de départ au plus égale
 * à la plus haute. Rend des chemins sous `merchants`.
 */
export function merchantsIssues(
  merchants: Merchants,
  referencePrice: (goodId: string) => number | undefined,
): { path: (string | number)[]; message: string }[] {
  const issues: { path: (string | number)[]; message: string }[] = [];
  const terms = merchants.negotiation;
  if (terms && terms.baseConcessionBps > terms.maxConcessionBps)
    issues.push({
      path: ['negotiation', 'maxConcessionBps'],
      message: 'below the base concession',
    });
  for (const [model, rules] of Object.entries(merchants.models)) {
    const at = ['models', model];
    if (rules.minDays > rules.maxDays)
      issues.push({ path: [...at, 'maxDays'], message: 'below the minimum' });
    const seen = new Set<string>();
    rules.offers.forEach((offer, index) => {
      const here = [...at, 'offers', index];
      const reference = referencePrice(offer.goodId);
      if (reference === undefined)
        issues.push({ path: [...here, 'goodId'], message: `unknown good "${offer.goodId}"` });
      const key = `${offer.side} ${offer.goodId}`;
      if (seen.has(key))
        issues.push({ path: [...here, 'goodId'], message: `"${offer.goodId}" offered twice` });
      seen.add(key);
      if (offer.minQuantity > offer.maxQuantity)
        issues.push({ path: [...here, 'maxQuantity'], message: 'below the minimum' });
      if (offer.minPriceBps > offer.maxPriceBps)
        issues.push({ path: [...here, 'maxPriceBps'], message: 'below the minimum' });
      const top = reference === undefined ? 0n : BigInt(reference) * BigInt(offer.maxPriceBps);
      if (((top + 9_999n) / 10_000n) * BigInt(offer.maxQuantity) > BigInt(Number.MAX_SAFE_INTEGER))
        issues.push({ path: [...here, 'maxQuantity'], message: 'the offer amount overflows' });
    });
  }
  // Un bien qu'un marchand achète aussi cher qu'un autre, ou lui-même, le revend ferait sortir l'écart du robinet sans
  // production, aux escales simultanées (#1151) : chaque écart de vente le plus bas passe l'écart d'achat le plus haut
  // de ce bien, sur tous les modèles. La contre-offre (#745) n'atteint que ces deux écarts.
  const topBuy = new Map<string, number>();
  for (const rules of Object.values(merchants.models))
    for (const { side, goodId, maxPriceBps } of rules.offers)
      if (side === 'buy') topBuy.set(goodId, Math.max(topBuy.get(goodId) ?? 0, maxPriceBps));
  for (const [model, rules] of Object.entries(merchants.models))
    rules.offers.forEach((sell, index) => {
      if (sell.side === 'sell' && (topBuy.get(sell.goodId) ?? 0) >= sell.minPriceBps)
        issues.push({
          path: ['models', model, 'offers', index, 'minPriceBps'],
          message: 'not above the highest buying price of this good',
        });
    });
  return issues;
}
