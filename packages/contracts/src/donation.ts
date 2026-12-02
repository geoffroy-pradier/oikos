import { z } from 'zod';

/** Ornements qu'un don offre à la cité (#753), dessinés en SVG ; la base reprend la liste (`city_ornaments_ornament`). */
export const CITY_ORNAMENTS = ['stele', 'statue', 'fountain'] as const;
export type CityOrnament = (typeof CITY_ORNAMENTS)[number];

/**
 * Commande `shop.donate` (docs/specs/09-monetisation.md ; #753) : le compte ouvre un don à la cité de sa maison, d'un
 * montant libre en centimes d'euro entre les bornes de la configuration, pour un ornement signé du nom de sa maison ou
 * anonyme. L'avis du fournisseur qui le paie pose l'ornement. Aucun effet de jeu.
 */
export const shopDonateInputSchema = z.strictObject({
  amountCents: z.number().int().min(1).max(100_000),
  ornament: z.enum(CITY_ORNAMENTS),
  signed: z.boolean(),
});
export type ShopDonateInput = z.infer<typeof shopDonateInputSchema>;
/** Le don ouvert et l'adresse de la page de paiement du fournisseur. */
export const shopDonateOutputSchema = z.object({
  orderId: z.uuid(),
  checkoutUrl: z.url({ protocol: /^https?$/ }),
});
export type ShopDonateOutput = z.infer<typeof shopDonateOutputSchema>;
export const SHOP_DONATE_ERROR_CODES = [
  /** Aucun fournisseur de paiement n'est configuré : la boutique est fermée. */
  'SHOP_CLOSED',
  /** Le compte n'a pas 18 ans révolus d'après sa déclaration, comme pour tout achat. */
  'ADULTS_ONLY',
  /** La configuration en vigueur ne borne aucun don : le don est fermé. */
  'DONATION_CLOSED',
  /** Le montant est hors des bornes de la configuration en vigueur. */
  'AMOUNT_OUT_OF_BOUNDS',
  /** Le compte n'a pas de maison, donc pas de cité. */
  'HOUSE_NOT_FOUND',
] as const;

/** Un don payé a posé son ornement dans la cité ; `donorHouseId` est nul pour un don anonyme. Sans montant. */
export const cityOrnamentPlacedSchema = z.strictObject({
  type: z.literal('CityOrnamentPlaced'),
  payload: z.strictObject({
    orderId: z.uuid(),
    cityId: z.uuid(),
    ornament: z.enum(CITY_ORNAMENTS),
    donorHouseId: z.uuid().nullable(),
  }),
});

/** L'ornement d'un don remboursé (#754) a été retiré de la cité : plus personne ne le voit. */
export const cityOrnamentRemovedSchema = z.strictObject({
  type: z.literal('CityOrnamentRemoved'),
  payload: z.strictObject({
    orderId: z.uuid(),
    cityId: z.uuid(),
    ornament: z.enum(CITY_ORNAMENTS),
  }),
});
