import type { ShopRulesRow } from '@oikos/contracts';
import { describe, expect, it } from 'vitest';
import { formatEuros, offerCosmetic, parseShopRules, shopOffers } from './shop';

const row = {
  offers: [
    { id: 'patron_month', priceCents: 499, grants: ['patron'], durationDays: 30 },
    { id: 'blazon_star', priceCents: 299, grants: ['blazon_star'], durationDays: null },
    { id: 'frame_laurel', priceCents: 199, grants: ['frame_laurel'], durationDays: null },
    { id: 'mystery', priceCents: 100, grants: ['patron', 'frame_laurel'], durationDays: null },
  ],
  donation_min_cents: 100,
  donation_max_cents: 10_000,
};

/** Ligne lue et acceptée par le contrat ; un refus fait échouer le test. */
function rules(value: unknown): ShopRulesRow {
  const parsed = parseShopRules(value);
  if (!parsed) throw new Error('shop_rules refusée');
  return parsed;
}
function at<T>(list: readonly T[], index: number): T {
  const item = list[index];
  if (item === undefined) throw new Error(`rien à ${index}`);
  return item;
}

describe('offres de la boutique (9, #755)', () => {
  it('lit les offres de shop_rules, abonnement ou cosmétique d’après leurs droits', () => {
    const offers = shopOffers(rules(row));
    expect(offers.map((offer) => [offer.id, offer.kind])).toEqual([
      ['patron_month', 'subscription'],
      ['blazon_star', 'cosmetic'],
      ['frame_laurel', 'cosmetic'],
      ['mystery', 'other'],
    ]);
    expect(offerCosmetic(at(offers, 1))).toEqual({ id: 'blazon_star', slot: 'blazon' });
    expect(offerCosmetic(at(offers, 2))).toEqual({ id: 'frame_laurel', slot: 'frame' });
    expect(offerCosmetic(at(offers, 0))).toBeNull();
    expect(offerCosmetic(at(offers, 3))).toBeNull();
  });

  it('une boutique sans offre est vide ; une ligne refusée par le contrat est une lecture en échec', () => {
    expect(
      shopOffers(rules({ offers: [], donation_min_cents: null, donation_max_cents: null })),
    ).toEqual([]);
    expect(parseShopRules({ ...row, offers: [{ ...row.offers[0], id: null }] })).toBeNull();
    expect(parseShopRules({ ...row, donation_max_cents: 50 })).toBeNull();
    expect(parseShopRules(null)).toBeNull();
  });

  it('écrit le prix en euros depuis des centimes entiers', () => {
    expect(formatEuros(499, 'en')).toBe('€4.99');
    expect(formatEuros(499, 'fr').replace(/\s/g, ' ')).toBe('4,99 €');
  });
});
