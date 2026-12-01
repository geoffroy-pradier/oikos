import { z } from 'zod';

/**
 * Langues du jeu (docs/specs/10-ux-ui.md, Exigences ; 01-vision.md, Cible ; #756) : le français, puis l'anglais.
 * Langue d'une interface, d'un gabarit du moteur ou d'un compte : toujours l'une d'elles.
 */
export const LOCALES = ['fr', 'en'] as const;
export type Locale = (typeof LOCALES)[number];
export const localeSchema = z.enum(LOCALES);

/**
 * Textes d'un catalogue de traduction par chemin : clés pointées, rang d'une liste compris (`drought.2`). Une valeur
 * nulle, un groupe vide ou une liste vide comptent pour un texte vide à leur chemin : ils ne passent pas inaperçus.
 */
export function catalogueTexts(node: unknown, path = ''): Map<string, string> {
  const texts = new Map<string, string>();
  const visit = (value: unknown, at: string) => {
    if (value === null || value === undefined) texts.set(at, '');
    else if (typeof value === 'object') {
      const entries = Object.entries(value);
      if (entries.length === 0) texts.set(at, '');
      for (const [key, child] of entries) visit(child, at ? `${at}.${key}` : key);
    } else texts.set(at, String(value));
  };
  visit(node, path);
  return texts;
}

/** Variables d'un texte (`{{count}}`, `{{price, number}}`), triées, entre crochets : `[count price]`. */
const variables = (text: string) =>
  `[${[...new Set([...text.matchAll(/\{\{\s*([\w.]+)/g)].map((match) => match[1]))].sort().join(' ')}]`;

/**
 * Écarts entre les catalogues d'une même interface, un par langue (#756) : chaque clé absente d'une langue mais
 * présente dans une autre, chaque texte vide, et chaque texte dont les variables diffèrent d'une langue à l'autre.
 * Chaque écart se nomme (`en: missing "home.title"`) ; aucun écart, une liste vide.
 */
export function translationGaps(catalogues: Readonly<Record<Locale, unknown>>): string[] {
  const texts = LOCALES.map((locale) => [locale, catalogueTexts(catalogues[locale])] as const);
  const paths = [...new Set(texts.flatMap(([, map]) => [...map.keys()]))].sort();
  const gaps: string[] = [];
  for (const path of paths) {
    for (const [locale, map] of texts) {
      const text = map.get(path);
      if (text === undefined) gaps.push(`${locale}: missing "${path}"`);
      else if (text.trim() === '') gaps.push(`${locale}: empty "${path}"`);
    }
    const found = texts.flatMap(([locale, map]) => {
      const text = map.get(path);
      return text === undefined ? [] : [[locale, variables(text)] as const];
    });
    if (new Set(found.map(([, names]) => names)).size > 1)
      gaps.push(
        `"${path}": variables differ (${found.map((entry) => entry.join(' ')).join(', ')})`,
      );
  }
  return gaps;
}

/**
 * Commande `account.setLocale` (#756) : le compte choisit sa langue, que le client envoie au premier choix (celle du
 * navigateur, ou celle choisie avant la connexion) puis à chaque changement. Elle suit le compte d'un appareil à
 * l'autre ; le moteur la lit pour ses notifications et ses courriels.
 */
export const accountSetLocaleInputSchema = z.strictObject({ locale: localeSchema });
export type AccountSetLocaleInput = z.infer<typeof accountSetLocaleInputSchema>;
export const accountSetLocaleOutputSchema = z.object({ locale: localeSchema });
export type AccountSetLocaleOutput = z.infer<typeof accountSetLocaleOutputSchema>;
/** Aucun refus propre : toute langue du jeu se choisit, même déjà choisie. */
export const ACCOUNT_SET_LOCALE_ERROR_CODES = [] as const;

/** La langue d'un compte a changé (ou a été choisie une première fois). */
export const accountLocaleSetSchema = z.strictObject({
  type: z.literal('AccountLocaleSet'),
  payload: z.strictObject({ userId: z.uuid(), locale: localeSchema }),
});
