import type { AiRequest, AiResult } from '@oikos/ai';
import { OBOLS_PER_DRACHMA, type GameConfig } from '@oikos/config';
import {
  stewardRulesSchema,
  type StewardProposalRefusal,
  type StewardRule,
} from '@oikos/contracts';
import { z } from 'zod';
import { goodName } from '../oracle/compose';

/**
 * Traduction d'une consigne d'intendant par la passerelle IA (usage `steward`, 4.4, 8.1, 8.4, ADR 0005 ; #280). Le
 * modèle reçoit comme données le texte du joueur, les biens de la configuration et la recette du site, jamais dans
 * les consignes ; il rend des règles de la grammaire fermée, ou un refus. Règle 6 : il ne décide d'aucun nombre. Il
 * recopie chaque prix avec l'unité écrite par le joueur, que le code confronte au texte (`readNumbers`) puis convertit
 * en oboles, et chaque quantité doit être écrite en chiffres dans la consigne (une réserve absente vaut 0). Ce ne sont que des propositions : le joueur les
 * valide par `steward.setRules`, qui refait toutes ses vérifications.
 */
export const STEWARD_INSTRUCTIONS = [
  'Tu es l’intendant d’un site dans un jeu de gestion de la Grèce antique.',
  'Traduis la consigne du joueur (`instruction`, dans les données) en règles de gestion, de trois sortes seulement :',
  '{"kind": "collect"} récolte le site dès que possible ;',
  '{"kind": "sell", "good": id, "price": prix, "keep": n} vend le bien à ce prix l’unité ou plus, en gardant n unités',
  '(0 si la consigne n’en dit rien) ;',
  '{"kind": "buy", "good": id, "price": prix, "target": n} rachète un intrant du site (`inputs`) à ce prix l’unité',
  'ou moins, jusqu’à n unités en stock.',
  'Un prix est {"amount": nombre, "unit": "obol"} ou {"amount": nombre, "unit": "drachma"} : recopie le nombre et',
  'l’unité écrits par le joueur, sans conversion.',
  'N’utilise que des nombres écrits en chiffres dans la consigne ; n’en invente, n’en calcule et n’en convertis aucun.',
  'Un prix sans unité, décimal ou composé de drachmes et d’oboles rend la consigne ambiguë.',
  'Désigne chaque bien par son identifiant `id` dans `goods`.',
  'Au plus `maxRules` règles, une par sorte et par bien, dans l’ordre de la consigne.',
  'Réponds {"rules": [...]}.',
  'Si la consigne demande autre chose que ces règles, réponds {"refusal": "outOfGrammar"} ;',
  's’il y manque un prix, une quantité ou un bien, ou si elle est ambiguë, réponds {"refusal": "ambiguous"}.',
].join(' ');

/** Ce que rend une traduction : des règles de la grammaire, ou un refus motivé. */
export type Translation = { rules: StewardRule[] } | { refusal: StewardProposalRefusal };

/** Ce que l'IA sait du site : les biens de la configuration, et les extrants et intrants de sa recette. */
export interface StewardSite {
  goods: readonly string[];
  inputs: readonly string[];
  outputs: readonly string[];
  maxRules: number;
}

/** Site d'un intendant vu par la traduction, selon la configuration en vigueur et la recette du site. */
export function stewardSite(config: GameConfig, recipeId: string, maxRules: number): StewardSite {
  const recipe = config.recipes.find((candidate) => candidate.id === recipeId);
  return {
    goods: config.goods.map((good) => good.id),
    inputs: recipe?.inputs.map((stack) => stack.goodId) ?? [],
    outputs: recipe?.outputs.map((stack) => stack.goodId) ?? [],
    maxRules,
  };
}

/** Un prix tel que le joueur l'écrit : un nombre entier et son unité. */
export interface WrittenPrice {
  amount: number;
  unit: 'obol' | 'drachma';
}

/** Ce que la consigne écrit en chiffres : les seuls nombres qu'une proposition peut porter (règle 6). */
export interface WrittenNumbers {
  /** Prix : un nombre entier suivi de son unité, obole(s), obol(s), drachme(s), drachma(s). */
  prices: WrittenPrice[];
  /** Nombres entiers écrits sans unité de monnaie : les quantités possibles. */
  quantities: Set<number>;
  /**
   * Un nombre décimal (« 12,5 »), un prix composé (« 1 drachme, 3 oboles »), un mot de monnaie sans nombre en
   * chiffres (« une drachme »), un nombre joint à un autre par un signe (« 1/2 », « 12e3 », « 2-3 ») ou un mot qui en
   * change la valeur (« ½ », « et demie », « mille ») : la consigne est ambiguë.
   */
  ambiguous: boolean;
}

// Un nombre en chiffres latins, groupes de milliers séparés par une espace compris (« 1 000 »), qui ne prolonge pas
// un autre nombre ; sa partie décimale éventuelle ; son unité de monnaie éventuelle, mot entier.
const WRITTEN = new RegExp(
  String.raw`(?<![\d.,])(\d{1,3}(?:[ \u00a0\u202f]\d{3})+(?!\d)|\d+)([.,]\d+)?` +
    String.raw`(?:\s*(?:(drachm(?:es?|as?|ae|s)?)|(obol(?:es?|s)?))(?!\p{L}))?`,
  'giu',
);
// Ce qui peut séparer les deux parts d'un même prix : des signes et des mots de liaison, sans aucun autre mot.
const JOINT = new RegExp(
  String.raw`^(?:[^\p{L}]|(?<!\p{L})(?:et|and|plus|ou|or|puis|then|avec|with|en|de|du|des|a|à|of)(?!\p{L}))*$`,
  'iu',
);
// Un nombre joint à un autre par un signe (fraction, exposant, opération, intervalle, séparateur de milliers autre
// qu'une espace), un nombre collé après un point ou une virgule hors d'un nombre (« drachmes,40 », « .5 »), que
// `WRITTEN` ne lit pas, ou une fraction écrite en un seul signe : le code n'en lirait qu'un fragment.
const JOINED =
  /\d\s*[/\u2044\u2215\u00f7\u00d7xX*^+\u2212]\s*\d|\d['\u2019_\u2010-\u2015-]\d|\d[eE][+-]?\d|(?<!\d)[.,]\d|[\u00bc-\u00be\u2150-\u215f\u2189]/u;
// Un mot de monnaie : radical de la drachme, de l'obole, du talent, ou abréviation « dr », « drs », « ob ». Il n'est sûr que comme
// unité d'un nombre écrit en chiffres (« une drachme et 3 oboles », « 2 drachmes et trois oboles » : ambiguës).
export const CURRENCY = /drachm|obol|talent|(?<!\p{L})(?:dr|drs|ob)(?!\p{L})/giu;
// Un mot qui change la valeur d'un nombre écrit à côté : fraction (« demi », « moitié », « un cinquième », « half »),
// pourcentage (« % », « pour cent »), ou multiple (« cent », « mille », « douzaine », « double », « paire », « twice »).
const NUMBER_WORD = new RegExp(
  String.raw`%|(?<!\p{L})(?:demi|moiti|quart|tiers|cinqui|sixi|septi|huiti|neuvi|dixi|half|halv|third|fifth|` +
    String.raw`sixth|seventh|eighth|ninth|tenth|percent|cent|mille(?!\p{L})|millier|million|milliard|thousand|` +
    String.raw`billion|hundred|douzaine|dozen|double|triple|twice|paire(?!\p{L})|pair(?!\p{L}))`,
  'iu',
);

/**
 * Lit les nombres d'une consigne. Un nombre écrit en lettres n'en est pas un ; un nombre suivi d'une unité de
 * monnaie est un prix, et seulement un prix. La grammaire ne porte qu'un prix entier dans une seule unité : rendent
 * la consigne ambiguë une partie décimale, deux prix d'unités différentes que seuls des signes ou des mots de liaison
 * séparent (« 1 drachme 3 oboles », « 2 drachmes, 3 oboles », « 2 drachmes + 3 oboles »), un mot de monnaie qui
 * n'est pas l'unité d'un nombre en chiffres (`CURRENCY`), un nombre joint à un autre par un signe (`JOINED`) et un
 * mot qui change la valeur d'un nombre (`NUMBER_WORD`). Dans le doute, la consigne est ambiguë.
 */
export function readNumbers(text: string): WrittenNumbers {
  const read: WrittenNumbers = { prices: [], quantities: new Set(), ambiguous: false };
  if (JOINED.test(text)) read.ambiguous = true;
  if (NUMBER_WORD.test(text)) read.ambiguous = true;
  const units = new Set<number>();
  let previous: { unit: WrittenPrice['unit'] | null; end: number } | null = null;
  for (const match of text.matchAll(WRITTEN)) {
    const [whole, digits = '', decimals, drachma, obol] = match;
    const amount = Number(digits.replace(/\D/g, ''));
    const unit = drachma ? 'drachma' : obol ? 'obol' : null;
    const unitWord = drachma ?? obol;
    if (unitWord) units.add(match.index + whole.length - unitWord.length);
    if (decimals) read.ambiguous = true;
    else if (unit) read.prices.push({ amount, unit });
    else read.quantities.add(amount);
    const between = previous ? text.slice(previous.end, match.index) : '';
    if (previous?.unit && unit && previous.unit !== unit && JOINT.test(between))
      read.ambiguous = true;
    previous = { unit, end: match.index + whole.length };
  }
  for (const word of text.matchAll(CURRENCY)) if (!units.has(word.index)) read.ambiguous = true;
  return read;
}

/**
 * Refus que le code décide seul, avant tout appel : une consigne ambiguë par ses nombres ne se traduit pas, quoi
 * que le modèle réponde (le schéma la refuse aussi).
 */
export function refusalBeforeCall(text: string): StewardProposalRefusal | null {
  return readNumbers(text).ambiguous ? 'AMBIGUOUS' : null;
}

// Une consigne qui dit de ne rien garder (« sans rien garder », « keep nothing »).
const NOTHING = /(?<!\p{L})(?:rien|aucune?|nothing|none|z[eé]ro)(?!\p{L})/iu;
// Une consigne qui parle de garder une part du stock (« en gardant », « sauf », « keep », « hold »…).
const KEEPING =
  /(?<!\p{L})(?:gard|conserv|r[eé]serv|sauf|hormis|except|laiss|keep|kept|retain|hold|held|leav)/iu;

const price: z.ZodType<WrittenPrice> = z.strictObject({
  amount: z.number().int().positive(),
  unit: z.enum(['obol', 'drachma']),
});
const proposedRule = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('collect') }),
  z.strictObject({
    kind: z.literal('sell'),
    good: z.string(),
    price,
    keep: z.number().int().nonnegative(),
  }),
  z.strictObject({
    kind: z.literal('buy'),
    good: z.string(),
    price,
    target: z.number().int().positive(),
  }),
]);
const answer = z.union([
  z.strictObject({ rules: z.array(proposedRule).min(1).max(20) }),
  z.strictObject({ refusal: z.enum(['outOfGrammar', 'ambiguous']) }),
]);

/**
 * Schéma de la réponse, propre à une consigne et à un site : il rejette toute sorte hors de la grammaire, tout bien
 * inconnu, tout rachat qui ne vise pas un intrant du site, tout prix qui n'est pas écrit tel quel dans la consigne
 * (nombre et unité), toute quantité absente de la consigne, toute réponse qui laisse un prix écrit sans règle, toute
 * réserve de 0 quand une quantité écrite n'est employée par aucune règle ou quand la consigne parle de garder
 * (`KEEPING`) sans écrire de quantité ni dire de ne rien garder (`NOTHING`), et ce que `stewardRulesSchema` refuse (bornes,
 * doublons) ; il convertit les prix en oboles. Une consigne ambiguë par ses nombres est refusée quoi que le modèle
 * réponde. Un prix écrit sans unité ne se distingue pas d'une quantité : aucune règle ne peut le porter.
 */
export function translationSchema(text: string, site: StewardSite): z.ZodType<Translation> {
  const written = readNumbers(text);
  const isWritten = (p: WrittenPrice) =>
    written.prices.some((w) => w.amount === p.amount && w.unit === p.unit);
  const oboles = (p: WrittenPrice) => p.amount * (p.unit === 'drachma' ? OBOLS_PER_DRACHMA : 1);
  return answer.transform((value, ctx): Translation => {
    if (written.ambiguous) return { refusal: 'AMBIGUOUS' };
    if ('refusal' in value)
      return { refusal: value.refusal === 'outOfGrammar' ? 'OUT_OF_GRAMMAR' : 'AMBIGUOUS' };
    const issue = (message: string) => {
      ctx.addIssue({ code: 'custom', message });
      return z.NEVER;
    };
    if (value.rules.length > site.maxRules) return issue('too many rules');
    // Chaque prix écrit sert à une règle : sinon le modèle a choisi un prix parmi d'autres (« 2 drachmes moins
    // 1 obole »). Une réserve de 0 ne peut manquer que si chaque quantité écrite sert à une règle, et si la consigne
    // qui parle de garder sans écrire de quantité dit de ne rien garder (« sans rien garder »).
    const priced = value.rules.flatMap((rule) => (rule.kind === 'collect' ? [] : [rule.price]));
    if (
      !written.prices.every((w) => priced.some((p) => p.amount === w.amount && p.unit === w.unit))
    )
      return issue('a price written in the instruction left out');
    const used = new Set(
      value.rules.flatMap((rule) =>
        rule.kind === 'sell' ? [rule.keep] : rule.kind === 'buy' ? [rule.target] : [],
      ),
    );
    const unread = [...written.quantities].some((quantity) => !used.has(quantity));
    const keepWritten =
      unread || (KEEPING.test(text) && written.quantities.size === 0 && !NOTHING.test(text));
    const rules: StewardRule[] = [];
    for (const rule of value.rules) {
      if (rule.kind === 'collect') {
        rules.push(rule);
        continue;
      }
      const units = rule.kind === 'sell' ? rule.keep : rule.target;
      if (!site.goods.includes(rule.good)) return issue(`unknown good ${rule.good}`);
      if (rule.kind === 'buy' && !site.inputs.includes(rule.good)) return issue('not an input');
      if (!isWritten(rule.price)) return issue('a price not written as such in the instruction');
      if (!(written.quantities.has(units) || units === 0))
        return issue('a quantity absent from the instruction');
      if (rule.kind === 'sell' && units === 0 && keepWritten)
        return issue('a reserve written in the instruction left out');
      rules.push(
        rule.kind === 'sell'
          ? {
              kind: 'sell',
              goodId: rule.good,
              minPriceOboles: oboles(rule.price),
              keepUnits: units,
            }
          : {
              kind: 'buy',
              goodId: rule.good,
              maxPriceOboles: oboles(rule.price),
              targetUnits: units,
            },
      );
    }
    const checked = stewardRulesSchema.safeParse(rules);
    return checked.success ? { rules: checked.data } : issue('outside the grammar bounds');
  });
}

/** Requête de traduction : consignes constantes ; le texte du joueur et le site comme données ; repli : refus. */
export function translationRequest(text: string, site: StewardSite): AiRequest<Translation> {
  const goods = site.goods.map((id) => ({ id, fr: goodName('fr', id), en: goodName('en', id) }));
  return {
    usage: 'steward',
    instructions: STEWARD_INSTRUCTIONS,
    data: {
      instruction: text,
      goods,
      inputs: site.inputs,
      outputs: site.outputs,
      maxRules: site.maxRules,
    },
    schema: translationSchema(text, site),
    fallback: { refusal: 'AI_UNAVAILABLE' },
  };
}

/** La réponse d'une traduction : celle du modèle, ou le refus qui dit pourquoi le repli a servi. */
export function translationOf(result: AiResult<Translation>): Translation {
  if (result.source === 'ai') return result.value;
  return { refusal: result.outcome === 'invalid' ? 'INVALID_PROPOSAL' : 'AI_UNAVAILABLE' };
}
