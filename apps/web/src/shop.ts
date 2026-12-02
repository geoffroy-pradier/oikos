import { COSMETIC_SLOT, isCosmetic, type Cosmetic } from '@oikos/config/cosmetics';
import { AGE_RULES } from '@oikos/config/age';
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

/** Clé de `shop.gives.*` : ce que donne l'offre, d'après son genre et l'emplacement de son cosmétique. */
export const givesKey = (offer: ShopOffer): string =>
  offer.kind === 'subscription' ? 'patron' : (offerCosmetic(offer)?.slot ?? 'other');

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
  for (const p of periods)
    if (isCosmetic(p.entitlement) && running(p, now)) owned.add(p.entitlement);
  return owned;
}

const order = z.object({
  id: z.string(),
  status: z.string(),
  cancelled_at: z.string().nullable(),
  refunded_at: z.string().nullable(),
});
/** Une commande lue dans `my_shop_orders`. */
export type Order = z.infer<typeof order>;

/** Commandes lues ; `null` si une ligne est illisible. */
export function parseOrders(rows: unknown): Order[] | null {
  const parsed = z.array(order).safeParse(rows);
  return parsed.success ? parsed.data : null;
}

/**
 * Abonnement Mécène du compte (9, #752) : la fin du droit (dernière période, qui court ou à venir ; `null` sans
 * droit) et si une commande payée peut encore être résiliée. Un droit sans commande payée non résiliée est dit résilié.
 */
export function patronOf(
  periods: readonly Period[],
  orders: readonly Order[],
  now: number,
): { endsAt: number; cancellable: boolean } | null {
  const live = periods.filter(
    (p) => p.entitlement === 'patron' && (p.ends_at === null || Date.parse(p.ends_at) > now),
  );
  if (live.length === 0) return null;
  const ids = new Set(live.map((p) => p.order_id));
  const endsAt = Math.max(
    ...live.map((p) => (p.ends_at === null ? Infinity : Date.parse(p.ends_at))),
  );
  const cancellable = orders.some(
    (o) =>
      ids.has(o.id) && o.status === 'paid' && o.cancelled_at === null && o.refunded_at === null,
  );
  return { endsAt, cancellable };
}
