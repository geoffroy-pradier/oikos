import { AGE_RULES } from '@oikos/config/age';
import { COSMETIC_SLOT, isCosmetic, type Cosmetic } from '@oikos/config/cosmetics';
import { shopRulesRowSchema, type ShopRulesRow } from '@oikos/contracts';
import { isAdult, localTime } from '@oikos/sim';
import { z } from 'zod';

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

/** Majorité du compte d'après `public.my_birth` : `undeclared` pour un compte d'avant la déclaration de naissance (#750). */
export type Buyer = 'adult' | 'minor' | 'undeclared';

const birthRows = z.array(
  z.object({ birth_year: z.number().int(), birth_month: z.number().int() }),
);

/**
 * Le compte peut-il acheter, au jour `now` dans le fuseau du jeu (même règle que `shop.checkout`, `isAdult`) ?
 * `null` si la lecture est illisible : l'écran ne devine pas et laisse l'API décider (`ADULTS_ONLY`).
 */
export function buyerOf(rows: unknown, timezone: string, now: Date): Buyer | null {
  const parsed = birthRows.safeParse(rows);
  if (!parsed.success) return null;
  const birth = parsed.data[0];
  if (!birth) return 'undeclared';
  const today = localTime(now, timezone);
  return isAdult({ year: birth.birth_year, month: birth.birth_month }, today, AGE_RULES.adultAge)
    ? 'adult'
    : 'minor';
}
