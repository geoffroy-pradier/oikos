import { describe, expect, it } from 'vitest';
import { domainEventSchema } from './events';
import {
  accountSetLocaleInputSchema,
  catalogueTexts,
  LOCALES,
  localeSchema,
  translationGaps,
} from './locale';

describe('langues (#756)', () => {
  it('le français puis l’anglais, et aucune autre', () => {
    expect(LOCALES).toEqual(['fr', 'en']);
    expect(localeSchema.safeParse('en').success).toBe(true);
    for (const other of ['de', 'EN', 'fr-FR', '', null])
      expect(localeSchema.safeParse(other).success).toBe(false);
  });
});

describe('catalogueTexts', () => {
  it('nomme chaque texte par son chemin, rang d’une liste compris', () => {
    const texts = catalogueTexts({ a: { b: 'x', c: ['y', 'z'] }, d: 'w', e: {} });
    expect([...texts]).toEqual([
      ['a.b', 'x'],
      ['a.c.0', 'y'],
      ['a.c.1', 'z'],
      ['d', 'w'],
      ['e', ''],
    ]);
  });

  it('une valeur nulle, un groupe vide ou une liste vide comptent pour un texte vide', () => {
    expect([...catalogueTexts({ a: null, b: {}, c: [], d: { e: [] } })]).toEqual([
      ['a', ''],
      ['b', ''],
      ['c', ''],
      ['d.e', ''],
    ]);
  });
});

describe('translationGaps', () => {
  it('aucun écart entre deux catalogues de mêmes clés et mêmes variables', () => {
    expect(
      translationGaps({
        fr: { home: { title: 'Maison', count_one: '{{count}} site' }, oracles: ['a', 'b'] },
        en: { home: { title: 'House', count_one: '{{ count }} site' }, oracles: ['c', 'd'] },
      }),
    ).toEqual([]);
  });

  it('nomme chaque clé manquante, dans les deux sens, à toute profondeur', () => {
    expect(
      translationGaps({
        fr: {
          home: { title: 'Maison', sites: 'Sites' },
          only: { fr: 'x' },
          oracles: ['a', 'b', 'c'],
        },
        en: { home: { title: 'House' }, extra: 'Extra', oracles: ['d', 'e'] },
      }),
    ).toEqual([
      'fr: missing "extra"',
      'en: missing "home.sites"',
      'en: missing "only.fr"',
      'en: missing "oracles.2"',
    ]);
  });

  it('une clé feuille dans une langue et un groupe dans l’autre manque des deux côtés', () => {
    expect(translationGaps({ fr: { a: 'x' }, en: { a: { b: 'y' } } })).toEqual([
      'en: missing "a"',
      'fr: missing "a.b"',
    ]);
  });

  it('nomme une valeur nulle, et un groupe ou une liste vide face à une clé absente de l’autre côté', () => {
    expect(
      translationGaps({ fr: { a: null, b: {}, c: [], d: 'x' }, en: { a: 'A', d: 'y' } }),
    ).toEqual([
      'fr: empty "a"',
      'fr: empty "b"',
      'en: missing "b"',
      'fr: empty "c"',
      'en: missing "c"',
    ]);
  });

  it('nomme un texte vide, ou fait de blancs', () => {
    expect(translationGaps({ fr: { a: '', b: 'x' }, en: { a: 'A', b: '  ' } })).toEqual([
      'fr: empty "a"',
      'en: empty "b"',
    ]);
  });

  it('nomme un texte dont les variables diffèrent d’une langue à l’autre', () => {
    expect(
      translationGaps({
        fr: { price: '{{amount}} oboles pour {{good}}', same: '{{a}} {{b}}' },
        en: { price: '{{amount}} obols', same: '{{b}} then {{a}}' },
      }),
    ).toEqual(['"price": variables differ (fr [amount good], en [amount])']);
  });
});

describe('account.setLocale (#756)', () => {
  it('une langue du jeu, et rien d’autre : ni compte, ni champ inconnu', () => {
    expect(accountSetLocaleInputSchema.parse({ locale: 'en' })).toEqual({ locale: 'en' });
    for (const bad of [{}, { locale: 'de' }, { locale: 'en', userId: crypto.randomUUID() }])
      expect(accountSetLocaleInputSchema.safeParse(bad).success).toBe(false);
  });

  it('l’événement porte le compte et la langue, rien de plus', () => {
    const userId = crypto.randomUUID();
    const event = { type: 'AccountLocaleSet', payload: { userId, locale: 'fr' } };
    expect(domainEventSchema.parse(event)).toEqual(event);
    expect(
      domainEventSchema.safeParse({ ...event, payload: { ...event.payload, email: 'x' } }).success,
    ).toBe(false);
  });
});
