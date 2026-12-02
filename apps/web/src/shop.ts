import { COSMETIC_SLOT, isCosmetic, type Cosmetic } from '@oikos/config/cosmetics';
import { shopRulesRowSchema, type ShopRulesRow } from '@oikos/contracts';

/** Ce que vend une offre : l'abonnement Mécène (à durée) ou un cosmétique (sans fin), d'après ses droits. */
export type OfferKind = 'subscription' | 'cosmetic' | 'other';

/** Une offre de la boutique (9, `shop.offers`) : prix en centimes d'euro, droits accordés, durée en jours si abonnement. */
export interface ShopOffer {
  id: string;
  priceCents: number;
  grants: readonly string[];
  durationDays: number | null;
  kind: OfferKind;
}

/** Ligne de `public.shop_rules` (#1398) ; `null` si elle est refusée par le contrat : une lecture en échec, pas une boutique vide. */
export const parseShopRules = (row: unknown): ShopRulesRow | null => {
  const parsed = shopRulesRowSchema.safeParse(row);
  return parsed.success ? parsed.data : null;
};

/**
 * Offres en vente, dans l'ordre de la configuration en vigueur. Le prix lu est celui que `shop.checkout` attend : un
 * prix changé depuis est refusé par l'API (`PRICE_CHANGED`), le joueur ne paie jamais un autre montant que celui vu.
 */
export function shopOffers(rules: ShopRulesRow): ShopOffer[] {
  return rules.offers.map((offer) => ({
    id: offer.id,
    priceCents: offer.priceCents,
    grants: offer.grants,
    durationDays: offer.durationDays,
    kind:
      offer.durationDays !== null
        ? 'subscription'
        : offer.grants.length === 1 && isCosmetic(offer.grants[0] ?? '')
          ? 'cosmetic'
          : 'other',
  }));
}

/** Le cosmétique que vend une offre, et son emplacement ; `null` pour toute autre offre. */
export function offerCosmetic(offer: ShopOffer): { id: Cosmetic; slot: 'blazon' | 'frame' } | null {
  const [grant] = offer.grants;
  return offer.kind === 'cosmetic' && grant && isCosmetic(grant)
    ? { id: grant, slot: COSMETIC_SLOT[grant] }
    : null;
}

/** Prix écrit en euros dans la langue donnée, depuis des centimes entiers (affichage seul). */
export function formatEuros(cents: number, language: string): string {
  return new Intl.NumberFormat(language, { style: 'currency', currency: 'EUR' }).format(
    cents / 100,
  );
}
