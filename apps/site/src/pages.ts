import { LOCALES, type Locale } from '@oikos/contracts';
import en from './locales/en.json' with { type: 'json' };
import fr from './locales/fr.json' with { type: 'json' };

/**
 * Site public (docs/specs/10-ux-ui.md, Exigences ; 01-vision.md, Cible ; #756) : une page d'accueil par langue, le
 * français à la racine et l'anglais sous `/en/`, composée des seuls catalogues `fr` et `en`, tenus à parité. Chaque
 * page se déclare dans sa langue (`lang`) et nomme l'autre (`hreflang`) ; le lien vers l'autre langue se lit dans
 * celle-ci.
 */
export type SiteTexts = typeof fr;
export const SITE_TEXTS: Readonly<Record<Locale, SiteTexts>> = { fr, en };
/** Adresse de la page de chaque langue, sous la racine du site. */
export const SITE_PATHS: Readonly<Record<Locale, string>> = { fr: '/', en: '/en/' };

export interface SiteOptions {
  /** Adresse du jeu, vers laquelle mène « Jouer » : absolue (`https:`) ou sous la racine (`/`). */
  playUrl: string;
}

const ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};
/** Texte sûr dans le corps d'un élément comme dans la valeur d'un attribut entre guillemets. */
export const escapeHtml = (text: string) =>
  text.replace(/[&<>"']/g, (char) => ESCAPES[char] ?? char);

function playUrl(url: string): string {
  if (/^\/(?!\/)/.test(url) || /^https:\/\/[^\s/]+/.test(url)) return url;
  throw new Error(`Invalid play URL: ${url}`);
}

/** Page d'accueil d'une langue, document HTML complet. */
export function renderPage(locale: Locale, options: SiteOptions): string {
  const texts = SITE_TEXTS[locale];
  const other = LOCALES.find((candidate) => candidate !== locale) ?? locale;
  const e = escapeHtml;
  const alternates = [
    ...LOCALES.map(
      (code) => `<link rel="alternate" hreflang="${code}" href="${SITE_PATHS[code]}">`,
    ),
    `<link rel="alternate" hreflang="x-default" href="${SITE_PATHS.fr}">`,
  ];
  const pillars = texts.pillars.items.map(
    (item) => `<li><h3>${e(item.title)}</h3><p>${e(item.text)}</p></li>`,
  );
  return [
    '<!doctype html>',
    `<html lang="${locale}">`,
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${e(texts.meta.title)}</title>`,
    `<meta name="description" content="${e(texts.meta.description)}">`,
    ...alternates,
    '</head>',
    '<body>',
    '<header>',
    `<p>${e(texts.header.brand)}</p>`,
    `<a href="${SITE_PATHS[other]}" hreflang="${other}" lang="${other}" aria-label="${e(texts.header.otherLanguageLabel)}">${e(texts.header.otherLanguage)}</a>`,
    '</header>',
    '<main>',
    `<h1>${e(texts.hero.title)}</h1>`,
    `<p>${e(texts.hero.lead)}</p>`,
    `<p><a href="${e(playUrl(options.playUrl))}">${e(texts.hero.play)}</a></p>`,
    `<section><h2>${e(texts.pillars.title)}</h2><ul>${pillars.join('')}</ul></section>`,
    '</main>',
    `<footer><p>${e(texts.footer.note)}</p></footer>`,
    '</body>',
    '</html>',
    '',
  ].join('\n');
}

/** Pages du site, par chemin de fichier sous sa racine : `index.html` en français, `en/index.html` en anglais. */
export function sitePages(options: SiteOptions): Record<string, string> {
  return Object.fromEntries(
    LOCALES.map((locale) => [
      `${SITE_PATHS[locale].slice(1)}index.html`,
      renderPage(locale, options),
    ]),
  );
}
