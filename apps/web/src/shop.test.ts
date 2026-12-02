import { INITIAL_CONFIG, type GameConfig } from '@oikos/config';
import { describe, expect, it } from 'vitest';
import {
  buyerOf,
  formatEuros,
  offerCosmetic,
  ownedCosmetics,
  parsePeriods,
  shopOffers,
} from './shop';

describe('offres de la boutique (9, #755)', () => {
  it('reprend les offres de la configuration, abonnement ou cosmétique d’après leurs droits', () => {
    const offers = shopOffers();
    expect(offers.map((offer) => [offer.id, offer.kind])).toEqual([
      ['patron_month', 'subscription'],
      ['blazon_star', 'cosmetic'],
      ['blazon_lyre', 'cosmetic'],
      ['frame_laurel', 'cosmetic'],
      ['frame_gilded', 'cosmetic'],
    ]);
    expect(offerCosmetic(offers[1]!)).toEqual({ id: 'blazon_star', slot: 'blazon' });
    expect(offerCosmetic(offers[3]!)).toEqual({ id: 'frame_laurel', slot: 'frame' });
    expect(offerCosmetic(offers[0]!)).toBeNull();
  });

  it('sans section boutique, aucune offre', () => {
    expect(shopOffers({ ...(INITIAL_CONFIG as GameConfig), shop: undefined })).toEqual([]);
  });

  it('écrit le prix en euros depuis des centimes entiers', () => {
    expect(formatEuros(499, 'en')).toBe('€4.99');
    expect(formatEuros(499, 'fr').replace(/\s/g, ' ')).toBe('4,99 €');
  });
});

describe('majorité de l’acheteur (9, #750)', () => {
  const tz = 'Europe/Paris';
  const birth = (birth_year: number, birth_month: number) => [{ birth_year, birth_month }];
  it('le mois de naissance compte en entier : majeur le premier jour du mois qui suit', () => {
    expect(buyerOf(birth(2008, 3), tz, new Date('2026-03-31T10:00:00Z'))).toBe('minor');
    expect(buyerOf(birth(2008, 3), tz, new Date('2026-04-01T10:00:00Z'))).toBe('adult');
  });
  it('le jour se lit dans le fuseau du jeu, pas en UTC', () => {
    // 31 mars 22 h 30 UTC est déjà le 1er avril à Paris (heure d’été).
    expect(buyerOf(birth(2008, 3), tz, new Date('2026-03-31T22:30:00Z'))).toBe('adult');
    expect(buyerOf(birth(2008, 3), 'UTC', new Date('2026-03-31T22:30:00Z'))).toBe('minor');
  });
  it('sans déclaration, le compte n’est pas majeur ; une lecture illisible ne décide de rien', () => {
    expect(buyerOf([], tz, new Date())).toBe('undeclared');
    expect(buyerOf([{ birth_year: 'x' }], tz, new Date())).toBeNull();
    expect(buyerOf(null, tz, new Date())).toBeNull();
  });
});

describe('droits du compte (my_entitlements)', () => {
  const row = (entitlement: string, starts_at: string, ends_at: string | null) => ({
    entitlement,
    starts_at,
    ends_at,
    order_id: null,
  });
  const now = Date.parse('2026-12-02T12:00:00Z');
  it('ne retient que les cosmétiques dont une période court', () => {
    const periods = parsePeriods([
      row('blazon_star', '2026-12-01T00:00:00Z', null),
      row('frame_laurel', '2026-12-03T00:00:00Z', null),
      row('frame_gilded', '2026-11-01T00:00:00Z', '2026-12-02T12:00:00Z'),
      row('patron', '2026-12-01T00:00:00Z', '2027-01-01T00:00:00Z'),
    ]);
    expect([...ownedCosmetics(periods ?? [], now)]).toEqual(['blazon_star']);
  });
  it('une ligne illisible rend null, jamais un droit deviné', () => {
    expect(parsePeriods([{ entitlement: 'patron' }])).toBeNull();
  });
});
