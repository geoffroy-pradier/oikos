import type { AiRequest, AiResult } from '@oikos/ai';
import { OBOLS_PER_DRACHMA } from '@oikos/config';
import {
  merchantPriceSchema,
  merchantQuantitySchema,
  type MerchantDialogueRefusal,
} from '@oikos/contracts';
import { z } from 'zod';
import { goodName } from '../oracle/compose';
import { CURRENCY, readNumbers, type WrittenNumbers } from '../steward-instruction/translate';

/**
 * Dialogue avec un marchand PNJ (usage `merchant`, 8.1, 8.4, ADR 0005 ; #746). Le modèle lit le texte du joueur, y
 * reconnaît une contre-offre (un prix avec son unité, une quantité) et écrit la réplique du marchand ; le moteur seul
 * conclut, par `merchant.counterOffer` (#745), que le joueur lance après avoir lu la proposition. Règle 6 : le modèle
 * ne connaît ni la réserve, ni la concession, ni la mémoire du marchand, et il ne décide d'aucun nombre : le prix et la
 * quantité sont ceux que le texte écrit, que le code lit lui-même (`readNumbers`) et convertit en oboles.
 */
export const MERCHANT_INSTRUCTIONS = [
  'Tu es un marchand étranger de passage dans une cité grecque antique, dans un jeu de gestion.',
  'Un joueur t’écrit (`message`, dans les données) à propos de ton offre (`good` : le bien, `side` : `buy` si tu achètes ce bien,',
  '`sell` si tu le vends). Si le message propose un prix par unité et une quantité,',
  'réponds {"reply": texte, "offer": {"price": {"amount": nombre, "unit": "obol"}, "quantity": nombre}} :',
  '`offer` recopie le nombre et l’unité du prix écrits par le joueur, et la quantité qu’il écrit, sans conversion.',
  '`unit` vaut "obol" ou "drachma". N’utilise que des nombres écrits en chiffres dans le message ; n’en invente, n’en calcule',
  'et n’en convertis aucun. `reply` est une courte réplique de marchand à la première personne, sans aucun nombre',
  'ni mot de monnaie : tu ne décides d’aucun prix, le jeu répondra lui-même à la proposition.',
  'Si le message ne propose ni prix ni quantité, réponds {"refusal": "noOffer"} ;',
  's’il est ambigu (prix total ou par unité, plusieurs prix), réponds {"refusal": "ambiguous"}.',
].join(' ');

/** Ce que rend un dialogue : la réplique et la contre-offre lue dans le texte, ou le refus qui dit pourquoi pas. */
export type Dialogue =
  { reply: string; priceOboles: number; quantity: number } | { refusal: MerchantDialogueRefusal };

/** Ce que le modèle sait de l'offre : le bien, le sens (vu du marchand) et le marchand. Rien de plus (règle 6). */
export interface DialogueOffer {
  goodId: string;
  side: 'buy' | 'sell';
  merchantModel: string;
}

/**
 * Refus que le code décide seul, avant tout appel : des nombres ambigus (`readNumbers`), plusieurs prix ou plusieurs
 * quantités écrits, ou pas de prix écrit avec son unité, ou pas de quantité. Le schéma les refuse aussi, quoi que le
 * modèle réponde.
 */
export function refusalBeforeCall(text: string): MerchantDialogueRefusal | null {
  const written = readNumbers(text);
  if (written.ambiguous) return 'AMBIGUOUS';
  if (written.prices.length === 0 || written.quantities.size === 0) return 'NO_OFFER';
  const prices = new Set(written.prices.map((price) => `${price.amount} ${price.unit}`));
  return prices.size > 1 || written.quantities.size > 1 ? 'AMBIGUOUS' : null;
}

// Un nombre écrit en lettres (deux et plus), une fraction ou un multiple : une réplique n'en porte aucun (« un » est un
// article). Mots entiers seulement, au pluriel près : « tenez », « fournir », « centre » et « millet » passent.
const NUMBER_WORD = new RegExp(
  String.raw`(?<!\p{L})(?:deux|trois|quatre|cinq|six|sept|huit|neuf|dix|onze|douze|treize|quatorze|quinze|seize|vingt|` +
    String.raw`trente|quarante|cinquante|soixante|septante|octante|huitante|nonante|cent|mille|million|milliard|` +
    String.raw`douzaine|dizaine|vingtaine|trentaine|quarantaine|cinquantaine|soixantaine|centaine|millier|demi|demie|` +
    String.raw`moiti[eé]|tiers|quart|double|triple|paire|two|three|four|five|seven|eight|nine|ten|eleven|twelve|` +
    String.raw`thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|` +
    String.raw`eighty|ninety|hundred|thousand|dozen|half|halves|third|quarter|twice|pair)(?:s|es)?(?!\p{L})`,
  'iu',
);
// Un caractère de contrôle (dont NUL, que la base refuse), une moitié de paire de substitution ou un séparateur de ligne.
const CONTROL = /[\p{Cc}\p{Cs}\u2028\u2029]/u;

/** Une réplique sans chiffre, sans mot de monnaie ni nombre en lettres : le modèle n'y fixe aucun prix (règle 6). */
const CURRENCY_WORD = new RegExp(CURRENCY.source, 'iu');
export const replyHasNoNumber = (reply: string): boolean =>
  !/\d/.test(reply) && !CURRENCY_WORD.test(reply) && !NUMBER_WORD.test(reply);

const answer = z.union([
  z.strictObject({
    reply: z.string(),
    offer: z.strictObject({
      price: z.strictObject({
        amount: z.number().int().positive(),
        unit: z.enum(['obol', 'drachma']),
      }),
      quantity: z.number().int().positive(),
    }),
  }),
  z.strictObject({ refusal: z.enum(['noOffer', 'ambiguous']) }),
]);

/**
 * Schéma de la réponse, propre à un texte : il rend le refus que le code décide seul (`refusalBeforeCall`), rejette une
 * réplique vide, trop longue (`maxReplyLength`, configuration) ou qui porte un nombre, un prix qui n'est pas celui que
 * le texte écrit (nombre et unité) et une quantité qui n'y est pas écrite ; il convertit le prix en oboles et refuse
 * ce que la commande `merchant.counterOffer` refuserait de ses bornes. Toute autre sortie est rejetée : le repli sert.
 */
export function dialogueSchema(text: string, maxReplyLength: number): z.ZodType<Dialogue> {
  const early = refusalBeforeCall(text);
  const written: WrittenNumbers = readNumbers(text);
  return answer.transform((value, ctx): Dialogue => {
    if (early) return { refusal: early };
    const issue = (message: string) => {
      ctx.addIssue({ code: 'custom', message });
      return z.NEVER;
    };
    if ('refusal' in value)
      return { refusal: value.refusal === 'noOffer' ? 'NO_OFFER' : 'AMBIGUOUS' };
    const { price, quantity } = value.offer;
    const reply = value.reply.trim();
    if (reply.length === 0 || reply.length > maxReplyLength) return issue('reply length');
    if (CONTROL.test(reply)) return issue('a control character in the reply');
    if (!replyHasNoNumber(reply)) return issue('a number in the reply');
    if (!written.prices.some((w) => w.amount === price.amount && w.unit === price.unit))
      return issue('a price not written as such in the message');
    if (!written.quantities.has(quantity)) return issue('a quantity absent from the message');
    const priceOboles = price.amount * (price.unit === 'drachma' ? OBOLS_PER_DRACHMA : 1);
    const bounded = z
      .strictObject({ priceOboles: merchantPriceSchema, quantity: merchantQuantitySchema })
      .refine((offer) => Number.isSafeInteger(offer.priceOboles * offer.quantity))
      .safeParse({ priceOboles, quantity });
    return bounded.success ? { reply, ...bounded.data } : issue('outside the order bounds');
  });
}

/**
 * Requête de dialogue : consignes constantes ; le texte du joueur, le bien, le sens et le marchand comme données, et
 * rien d'autre ; repli : refus `AI_UNAVAILABLE`, et le formulaire de contre-offre reste la voie du jeu.
 */
export function dialogueRequest(
  text: string,
  offer: DialogueOffer,
  maxReplyLength: number,
): AiRequest<Dialogue> {
  return {
    usage: 'merchant',
    instructions: MERCHANT_INSTRUCTIONS,
    data: {
      message: text,
      good: {
        id: offer.goodId,
        fr: goodName('fr', offer.goodId),
        en: goodName('en', offer.goodId),
      },
      side: offer.side,
      merchant: offer.merchantModel,
    },
    schema: dialogueSchema(text, maxReplyLength),
    fallback: { refusal: 'AI_UNAVAILABLE' },
  };
}

/** La réponse d'un dialogue : celle du modèle, ou le refus qui dit pourquoi le repli a servi. */
export function dialogueOf(result: AiResult<Dialogue>): Dialogue {
  if (result.source === 'ai') return result.value;
  return { refusal: result.outcome === 'invalid' ? 'INVALID_PROPOSAL' : 'AI_UNAVAILABLE' };
}
