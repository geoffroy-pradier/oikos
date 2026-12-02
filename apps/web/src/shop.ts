import { AGE_RULES, INITIAL_CONFIG, type GameConfig } from '@oikos/config';
import { COSMETIC_SLOT, isCosmetic, type Cosmetic } from '@oikos/config/cosmetics';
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

/**
 * Offres en vente, dans l'ordre de la configuration. Le client lit celles que la version embarquée connaît ; un prix
 * que la configuration en vigueur a changé depuis est refusé par l'API (`PRICE_CHANGED`) : le joueur ne paie jamais un
 * autre montant que celui qu'il a vu.
 */
export function shopOffers(config: GameConfig = INITIAL_CONFIG as GameConfig): ShopOffer[] {
  return (config.shop?.offers ?? []).map((offer) => ({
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

const birthRows = z.array(z.object({ birth_year: z.number().int(), birth_month: z.number().int() }));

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

const period = z.object({
  entitlement: z.string(),
  starts_at: z.iso.datetime({ offset: true }),
  ends_at: z.iso.datetime({ offset: true }).nullable(),
  order_id: z.string().nullable().default(null),
});
/** Une période de droit lue dans `my_entitlements`. */
export type Period = z.infer<typeof period>;

/** Périodes de droit lues ; `null` si une ligne est illisible : l'écran n'affiche jamais un droit qu'il ne comprend pas. */
export function parsePeriods(rows: unknown): Period[] | null {
  const parsed = z.array(period).safeParse(rows);
  return parsed.success ? parsed.data : null;
}

/** La période court à l'instant `now` : commencée, et pas finie (fin exclue). */
export const running = (p: Period, now: number) =>
  Date.parse(p.starts_at) <= now && (p.ends_at === null || now < Date.parse(p.ends_at));

/** Cosmétiques dont le compte a le droit en cours. */
export function ownedCosmetics(periods: readonly Period[], now: number): Set<Cosmetic> {
  const owned = new Set<Cosmetic>();
  for (const p of periods) if (isCosmetic(p.entitlement) && running(p, now)) owned.add(p.entitlement);
  return owned;
}
