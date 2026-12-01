import { catalogueTexts, LOCALES, translationGaps } from '@oikos/contracts';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { escapeHtml, renderPage, SITE_TEXTS, sitePages } from './pages';

const OPTIONS = { playUrl: 'https://oikos.example/' };
/** Textes d'une langue, tels qu'ils paraissent dans la page. */
const texts = (locale: (typeof LOCALES)[number]) =>
  [...catalogueTexts(SITE_TEXTS[locale]).values()].map(escapeHtml);

describe('site public en français et en anglais (#756)', () => {
  it('fr et en ont exactement les mêmes clés et les mêmes variables : chaque écart est nommé', () => {
    expect(translationGaps(SITE_TEXTS)).toEqual([]);
  });

  it('une page par langue : le français à la racine, l’anglais sous /en/', () => {
    const pages = sitePages(OPTIONS);
    expect(Object.keys(pages).sort()).toEqual(['en/index.html', 'index.html']);
    expect(pages['index.html']).toBe(renderPage('fr', OPTIONS));
    expect(pages['en/index.html']).toBe(renderPage('en', OPTIONS));
  });

  it.each(LOCALES)('la page %s se déclare dans sa langue et nomme l’autre', (locale) => {
    const page = renderPage(locale, OPTIONS);
    expect(page.startsWith('<!doctype html>\n')).toBe(true);
    expect(page).toContain(`<html lang="${locale}">`);
    expect(page).toContain('<link rel="alternate" hreflang="fr" href="/">');
    expect(page).toContain('<link rel="alternate" hreflang="en" href="/en/">');
    expect(page).toContain('<link rel="alternate" hreflang="x-default" href="/">');
    const other = locale === 'fr' ? 'en' : 'fr';
    expect(page).toContain(
      `<a href="${other === 'fr' ? '/' : '/en/'}" hreflang="${other}" lang="${other}"`,
    );
    expect(page).toContain(
      `<a href="https://oikos.example/">${escapeHtml(SITE_TEXTS[locale].hero.play)}</a>`,
    );
  });

  it.each(LOCALES)(
    'la page %s porte chacun de ses textes, et aucun texte propre à l’autre langue',
    (locale) => {
      const page = renderPage(locale, OPTIONS);
      const own = texts(locale);
      const other = texts(locale === 'fr' ? 'en' : 'fr');
      expect(own.filter((text) => !page.includes(text))).toEqual([]);
      // Un texte de l'autre langue qui n'est pas aussi dans l'une des siennes (« English » est dans « French and
      // English ») ne paraît pas dans la page.
      expect(
        other.filter((text) => !own.some((mine) => mine.includes(text)) && page.includes(text)),
      ).toEqual([]);
    },
  );

  it('échappe les textes, et ne mène « Jouer » qu’à une adresse sûre', () => {
    expect(escapeHtml(`<a href="x">L'Agora & co</a>`)).toBe(
      '&lt;a href=&quot;x&quot;&gt;L&#39;Agora &amp; co&lt;/a&gt;',
    );
    expect(renderPage('fr', { playUrl: '/jeu/' })).toContain('<a href="/jeu/">');
    for (const playUrl of [
      'javascript:alert(1)',
      '//evil.example/',
      'http://oikos.example/',
      'jeu',
      '',
    ])
      expect(() => renderPage('fr', { playUrl })).toThrow('Invalid play URL');
  });
});

describe('typographie française du site (#869)', () => {
  const fr = [
    ...catalogueTexts(
      JSON.parse(readFileSync(new URL('./locales/fr.json', import.meta.url), 'utf8')) as unknown,
    ),
  ];

  it('une espace insécable précède « : », « ; », « ! » et « ? », jamais une espace ordinaire ni rien', () => {
    expect(fr.filter(([, text]) => /[ \t\n\u2009][:;!?]/.test(text)).map(([path]) => path)).toEqual(
      [],
    );
    expect(
      fr.filter(([, text]) => /[^\s\u00a0\u202f][:;!?](?=\s|$)/.test(text)).map(([path]) => path),
    ).toEqual([]);
    expect(fr.some(([, text]) => /\u00a0:/.test(text))).toBe(true);
  });
});
