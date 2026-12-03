import {
  MAX_MERCHANT_DIALOGUE_LENGTH,
  MAX_MERCHANT_QUANTITY,
  MERCHANT_DIALOGUE_REFUSALS,
} from '@oikos/contracts';
import { z } from 'zod';

/**
 * Marchands PNJ lus par le client (8.1, #744 à #746). Les escales en cours et leurs offres sont publiques dans le
 * monde de la maison ; les contre-offres et les dialogues ne se lisent que pour sa seule maison. Le prix de réserve du
 * marchand n'est lu nulle part : l'écran ne fait qu'annoncer, l'API fait foi.
 */

const id = z.string().min(1);
const count = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const price = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);

/** Colonnes lues dans `merchant_offers` : l'offre, avec son escale (marchand, cité, fin) et ce qui en reste. */
export const OFFER_COLUMNS =
  'id, visit_id, model, city_id, ends_at, good_id, side, price_oboles, quantity, remaining';
const offerRow = z.object({
  id,
  visit_id: id,
  model: z.string(),
  city_id: id,
  ends_at: z.string().min(1),
  good_id: id,
  side: z.enum(['buy', 'sell']),
  price_oboles: price,
  quantity: count,
  remaining: count,
});
/** Offre d'un marchand en escale. `side` est vu du marchand : il achète (`buy`) aux maisons ou leur vend (`sell`). */
export interface MerchantOffer {
  id: string;
  visitId: string;
  model: string;
  cityId: string;
  endsAt: string;
  goodId: string;
  side: 'buy' | 'sell';
  priceOboles: number;
  quantity: number;
  remaining: number;
}
/** Escale en cours : un marchand dans une cité, avec ses offres. */
export interface MerchantVisit {
  id: string;
  model: string;
  cityId: string;
  endsAt: string;
  offers: MerchantOffer[];
}

/** Offres lues, ou `null` si une ligne est illisible : jamais prises pour « aucune escale ». */
export function parseOffers(rows: unknown): MerchantOffer[] | null {
  const parsed = z.array(offerRow).safeParse(rows);
  if (!parsed.success) return null;
  return parsed.data.map((row) => ({
    id: row.id,
    visitId: row.visit_id,
    model: row.model,
    cityId: row.city_id,
    endsAt: row.ends_at,
    goodId: row.good_id,
    side: row.side,
    priceOboles: row.price_oboles,
    quantity: row.quantity,
    remaining: row.remaining,
  }));
}

/** Les offres rangées par escale, les escales qui finissent d'abord ; dans une escale, par bien puis par sens. */
export function groupVisits(offers: readonly MerchantOffer[]): MerchantVisit[] {
  const visits = new Map<string, MerchantVisit>();
  for (const offer of offers) {
    const visit = visits.get(offer.visitId) ?? {
      id: offer.visitId,
      model: offer.model,
      cityId: offer.cityId,
      endsAt: offer.endsAt,
      offers: [],
    };
    visit.offers.push(offer);
    visits.set(offer.visitId, visit);
  }
  return [...visits.values()]
    .map((visit) => ({
      ...visit,
      offers: visit.offers.sort(
        (a, b) => a.goodId.localeCompare(b.goodId) || a.side.localeCompare(b.side),
      ),
    }))
    .sort((a, b) => a.endsAt.localeCompare(b.endsAt) || a.id.localeCompare(b.id));
}

/** Montant d'un marché, prix par unité × quantité ; `null` s'il dépasse les entiers sûrs (la commande le refuse). */
export function marketTotal(priceOboles: number, quantity: number): number | null {
  const total = priceOboles * quantity;
  return Number.isSafeInteger(total) ? total : null;
}

/**
 * Issue d'une contre-offre, dont dépend le texte du marchand écrit à la main (8.1) : conclue, refusée avec un
 * prix suivant, ou refusée au dernier tour du jour (il ne donne plus de prix).
 */
export type CounterOutcome = 'accepted' | 'refused' | 'lastRound';
export function counterOutcome(result: {
  outcome: 'accepted' | 'refused';
  nextPriceOboles: number | null;
}): CounterOutcome {
  if (result.outcome === 'accepted') return 'accepted';
  return result.nextPriceOboles === null ? 'lastRound' : 'refused';
}

/** Colonnes lues dans `merchant_negotiation_rules` : rien d'autre de la configuration de l'IA n'y est lisible. */
export const NEGOTIATION_RULES_COLUMNS = 'dialogue_open, rounds_per_day';
const negotiationRow = z.object({
  dialogue_open: z.boolean(),
  rounds_per_day: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER).nullable(),
});
/**
 * Négociation de la configuration en vigueur (8.1, #1233) : si le dialogue avec les marchands est ouvert (usage `merchant`
 * et quota par maison), et les tours de contre-offre par offre et par jour de jeu (`null` : aucune négociation).
 */
export interface NegotiationRules {
  dialogueOpen: boolean;
  roundsPerDay: number | null;
}
/**
 * Ligne lue, ou `null` si elle est illisible. Aucune ligne (aucune version en vigueur) : ni dialogue, ni négociation,
 * comme l'API, qui refuse alors tout.
 */
export function parseNegotiationRules(raw: unknown): NegotiationRules | null {
  if (raw === null) return { dialogueOpen: false, roundsPerDay: null };
  const parsed = negotiationRow.safeParse(raw);
  if (!parsed.success) return null;
  return { dialogueOpen: parsed.data.dialogue_open, roundsPerDay: parsed.data.rounds_per_day };
}

/** Colonnes lues dans `my_merchant_rounds` : les tours joués ce jour de jeu, par maison et par offre. */
export const ROUND_COLUMNS = 'house_id, offer_id, rounds';
const roundRow = z.object({ house_id: id, offer_id: id, rounds: count });
/** Tours déjà joués ce jour par la maison sur l'offre (aucune ligne : aucun) ; `null` si une ligne est illisible. */
export function roundsPlayed(rows: unknown, houseId: string, offerId: string): number | null {
  const parsed = z.array(roundRow).safeParse(rows);
  if (!parsed.success) return null;
  return parsed.data
    .filter((row) => row.house_id === houseId && row.offer_id === offerId)
    .reduce((sum, row) => sum + row.rounds, 0);
}
/**
 * Tours qui restent aujourd'hui sur une offre, jamais négatifs (une version nouvelle a pu en réduire le nombre) ;
 * `null` si l'une des lectures manque, ou s'il n'y a pas de négociation : l'écran n'annonce alors rien, l'API juge.
 */
export function roundsLeft(roundsPerDay: number | null, played: number | null): number | null {
  if (roundsPerDay === null || played === null) return null;
  return Math.max(0, roundsPerDay - played);
}

/** Colonnes lues dans `my_merchant_dialogues`. */
export const DIALOGUE_COLUMNS =
  'id, offer_id, status, reply, price_oboles, quantity, refusal, created_at';
const dialogueRow = z.object({
  id,
  offer_id: id,
  status: z.enum(['pending', 'answered']),
  reply: z.string().max(MAX_MERCHANT_DIALOGUE_LENGTH).nullable(),
  price_oboles: price.nullable(),
  quantity: z.number().int().min(1).max(MAX_MERCHANT_QUANTITY).nullable(),
  refusal: z.enum(MERCHANT_DIALOGUE_REFUSALS).nullable(),
  created_at: z.string().min(1),
});
/** Message écrit à un marchand : en attente du moteur, ou répondu (réplique et proposition, ou refus motivé). */
export interface MerchantDialogue {
  id: string;
  offerId: string;
  status: 'pending' | 'answered';
  reply: string | null;
  proposal: { priceOboles: number; quantity: number } | null;
  refusal: (typeof MERCHANT_DIALOGUE_REFUSALS)[number] | null;
  createdAt: string;
}
/** Dialogues lus, le plus récent de chaque offre ; `null` si une ligne est illisible. */
export function parseDialogues(rows: unknown): Map<string, MerchantDialogue> | null {
  const parsed = z.array(dialogueRow).safeParse(rows);
  if (!parsed.success) return null;
  const latest = new Map<string, MerchantDialogue>();
  for (const row of parsed.data) {
    const before = latest.get(row.offer_id);
    if (before && before.createdAt >= row.created_at) continue;
    latest.set(row.offer_id, {
      id: row.id,
      offerId: row.offer_id,
      status: row.status,
      reply: row.reply,
      proposal:
        row.price_oboles !== null && row.quantity !== null
          ? { priceOboles: row.price_oboles, quantity: row.quantity }
          : null,
      refusal: row.refusal,
      createdAt: row.created_at,
    });
  }
  return latest;
}

/**
 * Stock libre de la maison d'un bien dans une cité (quantité moins réservations des ventes), lu dans
 * `my_inventories` ; `null` si une ligne est illisible : l'API juge alors seule.
 */
export function freeStock(rows: unknown, cityId: string, goodId: string): number | null {
  const parsed = z
    .array(z.object({ city_id: id, good_id: id, quantity: count, reserved: count }))
    .safeParse(rows);
  if (!parsed.success) return null;
  return parsed.data
    .filter((row) => row.city_id === cityId && row.good_id === goodId)
    .reduce((sum, row) => sum + Math.max(0, row.quantity - row.reserved), 0);
}

/**
 * Plus grande quantité qu'une maison peut prendre d'une offre : le reste de l'offre, borné par son stock libre quand
 * elle vend au marchand, par ce que sa trésorerie paie au prix proposé quand elle lui achète. Une lecture inconnue
 * (`null`) ne borne pas : l'API refuse (`INSUFFICIENT_STOCK`, `INSUFFICIENT_FUNDS`).
 */
export function tradeLimit(
  offer: Pick<MerchantOffer, 'side' | 'remaining'>,
  priceOboles: number,
  free: number | null,
  treasury: number | null,
): number {
  if (offer.side === 'buy')
    return free === null ? offer.remaining : Math.min(offer.remaining, free);
  return treasury === null
    ? offer.remaining
    : Math.min(offer.remaining, Math.floor(treasury / priceOboles));
}
