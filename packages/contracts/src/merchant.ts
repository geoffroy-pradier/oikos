import { z } from 'zod';

const oboles = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
/** Plus grande quantité d'une commande de marchand, reprise par le client pour lire un dialogue (#746, #747). */
export const MAX_MERCHANT_QUANTITY = 1_000_000;
const quantity = z.number().int().positive().max(MAX_MERCHANT_QUANTITY);
/** Sens d'une offre, vu du marchand : il achète aux maisons (`buy`) ou leur vend (`sell`). */
const side = z.enum(['buy', 'sell']);

/** Bornes d'un prix par unité et d'une quantité d'une commande de marchand, reprises par le dialogue (#746). */
export const merchantPriceSchema = oboles;
export const merchantQuantitySchema = quantity;

/**
 * Dialogue avec un marchand (docs/specs/08-ia.md, 8.1 et 8.4 ; #746) : pourquoi l'IA n'a donné aucune contre-offre.
 * `AI_UNAVAILABLE` : usage coupé, plafond atteint, quota, panne ou texte effacé ; `INVALID_PROPOSAL` : sortie rejetée ;
 * `AMBIGUOUS` : nombres ambigus dans le texte ; `NO_OFFER` : le texte n'écrit pas un prix avec son unité et une quantité.
 */
export const MERCHANT_DIALOGUE_REFUSALS = [
  'AI_UNAVAILABLE',
  'INVALID_PROPOSAL',
  'AMBIGUOUS',
  'NO_OFFER',
] as const;
export type MerchantDialogueRefusal = (typeof MERCHANT_DIALOGUE_REFUSALS)[number];

/**
 * Commande `merchant.trade` (docs/specs/08-ia.md, 8.1 ; 05-economie.md, 5.5 ; #744) : la maison prend une offre d'un
 * marchand PNJ en escale, au prix affiché. Elle lui vend depuis son stock libre dans la cité de l'escale, ou lui achète
 * vers ce stock, en une écriture et un mouvement de stock.
 */
export const merchantTradeInputSchema = z.strictObject({
  offerId: z.uuid(),
  quantity,
  /** Prix affiché que le joueur a vu, par unité : un autre est refusé (`PRICE_CHANGED`), rien n'est échangé. */
  expectedPriceOboles: oboles,
});
export type MerchantTradeInput = z.infer<typeof merchantTradeInputSchema>;

const trade = {
  offerId: z.uuid(),
  visitId: z.uuid(),
  cityId: z.uuid(),
  goodId: z.string(),
  side,
  quantity,
  priceOboles: oboles,
  /** Montant du marché : prix affiché × quantité, reçu par la maison si le marchand achète, payé sinon. */
  oboles,
};
export const merchantTradeOutputSchema = z.object({
  ...trade,
  /** Ce qui reste de l'offre après le marché. */
  remaining: z.number().int().nonnegative(),
});
export type MerchantTradeOutput = z.infer<typeof merchantTradeOutputSchema>;

export const MERCHANT_TRADE_ERROR_CODES = [
  'HOUSE_NOT_FOUND',
  /** Offre inconnue, d'un autre monde, ou d'un bien que la configuration en vigueur ne connaît plus. */
  'OFFER_NOT_FOUND',
  /** L'escale n'a pas commencé ou est finie. */
  'MERCHANT_NOT_IN_PORT',
  /** Le prix affiché n'est pas celui que le client a envoyé : rien n'est échangé. */
  'PRICE_CHANGED',
  /** La quantité dépasse ce qui reste de l'offre. */
  'OFFER_EXHAUSTED',
  /** Prix affiché × quantité n'est pas un entier sûr (#1151) : rien n'est échangé. */
  'AMOUNT_TOO_LARGE',
  /** Compte suspendu ou exclu, relu sous le verrou d'agora (#528, #1151). */
  'SUSPENDED',
  'INSUFFICIENT_FUNDS',
  /** Le stock libre de la maison dans la cité de l'escale, hors réservations des ventes, ne couvre pas la quantité. */
  'INSUFFICIENT_STOCK',
] as const;
export type MerchantTradeErrorCode = (typeof MERCHANT_TRADE_ERROR_CODES)[number];

export const merchantTradeEventSchema = z.strictObject({
  type: z.literal('MerchantTrade'),
  payload: z.strictObject({ ...trade, houseId: z.uuid() }),
});

/**
 * Commande `merchant.counterOffer` (docs/specs/08-ia.md, 8.1 et 8.2 ; 05-economie.md, 5.5 ; #745) : la maison propose
 * un autre prix au marchand pour une quantité d'une offre. Dans la réserve du marchand, elle conclut le marché à ce
 * prix comme `merchant.trade` ; sinon il répond par son prix suivant, en un nombre borné de tours par offre et par jour.
 */
export const merchantCounterOfferInputSchema = z
  .strictObject({
    offerId: z.uuid(),
    quantity,
    /** Prix proposé, par unité. */
    priceOboles: oboles,
  })
  .refine((input) => Number.isSafeInteger(input.priceOboles * input.quantity), {
    message: 'The amount must be a safe integer.',
    path: ['priceOboles'],
  });
export type MerchantCounterOfferInput = z.infer<typeof merchantCounterOfferInputSchema>;

const counterOffer = {
  offerId: z.uuid(),
  visitId: z.uuid(),
  /** Tour de cette contre-offre dans le jour de jeu, compté de 1. */
  round: z.number().int().positive(),
  quantity,
  priceOboles: oboles,
  outcome: z.enum(['accepted', 'refused']),
  /** Prix suivant du marchand après un refus ; nul si elle est acceptée ou au dernier tour du jour. */
  nextPriceOboles: oboles.nullable(),
};
export const merchantCounterOfferOutputSchema = z.object({
  ...counterOffer,
  /** Tours qui restent à la maison sur cette offre ce jour-là. */
  roundsLeft: z.number().int().nonnegative(),
  /** Le marché conclu au prix proposé, si elle est acceptée. */
  trade: merchantTradeOutputSchema.nullable(),
});
export type MerchantCounterOfferOutput = z.infer<typeof merchantCounterOfferOutputSchema>;

export const MERCHANT_COUNTER_OFFER_ERROR_CODES = [
  'HOUSE_NOT_FOUND',
  'SUSPENDED',
  'OFFER_NOT_FOUND',
  'MERCHANT_NOT_IN_PORT',
  /** Plus de tour ce jour-là sur cette offre, ou pas de négociation dans la configuration en vigueur. */
  'NEGOTIATION_CLOSED',
  'OFFER_EXHAUSTED',
  /** Vérifiés avant la réponse du marchand, au prix proposé : un refus ne dit rien de sa réserve. */
  'INSUFFICIENT_FUNDS',
  'INSUFFICIENT_STOCK',
] as const;
export type MerchantCounterOfferErrorCode = (typeof MERCHANT_COUNTER_OFFER_ERROR_CODES)[number];

/** Une contre-offre et la réponse du marchand ; le marché conclu, s'il y en a un, a aussi son `MerchantTrade`. */
export const merchantCounterOfferEventSchema = z.strictObject({
  type: z.literal('MerchantCounterOffer'),
  payload: z.strictObject({ ...counterOffer, houseId: z.uuid() }),
});

/** Longueur maximale, en caractères, du texte qu'un joueur écrit à un marchand (#746) ; la base la borne aussi. */
export const MAX_MERCHANT_DIALOGUE_LENGTH = 500;

/**
 * Commande `merchant.submitDialogue` (docs/specs/08-ia.md, 8.1 et 8.4 ; #746) : la maison écrit au marchand d'une offre
 * en escale ; le moteur fait lire ce texte par la passerelle IA et répond par la réplique du marchand avec la
 * contre-offre qu'il y lit, ou un refus. Elle ne conclut rien : le joueur envoie ensuite `merchant.counterOffer`.
 * Le texte n'entre pas au journal des commandes.
 */
export const merchantSubmitDialogueInputSchema = z.strictObject({
  offerId: z.uuid(),
  text: z
    .string()
    .trim()
    .min(1)
    .refine((text) => [...text].length <= MAX_MERCHANT_DIALOGUE_LENGTH, 'too long')
    // La base refuse NUL et un texte sans caractère visible (`\S`, qui compte U+001C à U+001F et U+0085 pour des espaces).
    .refine(
      (text) => !text.includes('\u0000') && /[^\s\p{Cc}]/u.test(text),
      'blank or control characters',
    ),
});
export type MerchantSubmitDialogueInput = z.infer<typeof merchantSubmitDialogueInputSchema>;

export const merchantSubmitDialogueOutputSchema = z.object({
  dialogueId: z.uuid(),
  offerId: z.uuid(),
  /** Instant du message (ISO 8601) ; la réponse suit au prochain passage du moteur. */
  submittedAt: z.iso.datetime(),
});
export type MerchantSubmitDialogueOutput = z.infer<typeof merchantSubmitDialogueOutputSchema>;

export const MERCHANT_SUBMIT_DIALOGUE_ERROR_CODES = [
  'HOUSE_NOT_FOUND',
  'SUSPENDED',
  /** Offre inconnue, d'un autre monde, ou d'un bien que la configuration en vigueur ne connaît plus. */
  'OFFER_NOT_FOUND',
  'MERCHANT_NOT_IN_PORT',
  /** IA coupée, plafond du mois atteint ou dialogues du jour de la maison épuisés : le formulaire reste. */
  'AI_UNAVAILABLE',
  /** Un message de cette maison à ce marchand sur cette offre attend encore sa réponse. */
  'DIALOGUE_PENDING',
] as const;
export type MerchantSubmitDialogueErrorCode = (typeof MERCHANT_SUBMIT_DIALOGUE_ERROR_CODES)[number];

/** Un message est écrit : ni son texte ni la réponse ne sont dans l'événement, privé comme lui. */
export const merchantDialogueSubmittedEventSchema = z.strictObject({
  type: z.literal('MerchantDialogueSubmitted'),
  payload: z.strictObject({ houseId: z.uuid(), offerId: z.uuid(), dialogueId: z.uuid() }),
});
