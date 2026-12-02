import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import en from './locales/en.json';

// Mentions de vente et de rétractation (9, #754) : la page du fournisseur factice et l'écran disent la même chose.
const payments = (language: 'fr' | 'en') =>
  JSON.parse(
    readFileSync(
      new URL(`../../../packages/payments/src/locales/${language}.json`, import.meta.url),
      'utf8',
    ),
  ) as { terms: string; withdrawal: string };
/** Le français du client porte une espace insécable avant « : » et « ; » (`locales.test.ts`), pas celui du fournisseur. */
const plain = (text: string) => text.replaceAll('\u00a0', ' ');
const fr = JSON.parse(readFileSync(new URL('./locales/fr.json', import.meta.url), 'utf8')) as {
  shop: { terms: string; withdrawal: string };
};

describe('mentions de vente (9, #754)', () => {
  it.each(['terms', 'withdrawal'] as const)(
    '« %s » est celle du fournisseur factice, en fr et en en',
    (key) => {
      expect(plain(fr.shop[key])).toBe(payments('fr')[key]);
      expect(en.shop[key]).toBe(payments('en')[key]);
    },
  );
  it('les mentions disent le prix toutes taxes comprises, l’absence d’avantage de jeu et la rétractation de 14 jours', () => {
    expect(payments('fr').terms).toContain('toutes taxes comprises');
    expect(payments('fr').terms).toContain('Aucun achat ne donne d’avantage de jeu');
    expect(payments('fr').withdrawal).toContain('14 jours');
    expect(payments('en').withdrawal).toContain('14-day');
  });
});
