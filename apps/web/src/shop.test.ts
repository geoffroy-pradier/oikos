import type { ShopRulesRow } from '@oikos/contracts';
import { describe, expect, it } from 'vitest';
import {
  buyerOf,
  formatEuros,
  offerCosmetic,
  ownedCosmetics,
  parseOrders,
  parsePeriods,
  patronOf,
  parseShopRules,
  shopOffers,
} from './shop';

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

describe('abonnement Mécène (my_entitlements, my_shop_orders)', () => {
  const now = Date.parse('2026-12-02T12:00:00Z');
  const periods = parsePeriods([
    {
      entitlement: 'patron',
      starts_at: '2026-11-15T00:00:00Z',
      ends_at: '2026-12-15T00:00:00Z',
      order_id: 'o1',
    },
    {
      entitlement: 'patron',
      starts_at: '2026-12-15T00:00:00Z',
      ends_at: '2027-01-14T00:00:00Z',
      order_id: 'o1',
    },
    {
      entitlement: 'patron',
      starts_at: '2026-01-01T00:00:00Z',
      ends_at: '2026-02-01T00:00:00Z',
      order_id: 'o0',
    },
  ]);
  const orders = (cancelled_at: string | null, refunded_at: string | null = null) =>
    parseOrders([{ id: 'o1', status: 'paid', cancelled_at, refunded_at }]) ?? [];
  it('la fin est celle de la dernière période, et une commande payée non résiliée se résilie', () => {
    expect(patronOf(periods ?? [], orders(null), now)).toEqual({
      endsAt: Date.parse('2027-01-14T00:00:00Z'),
      cancellable: true,
    });
  });
  it('résiliée ou remboursée, elle ne se résilie plus ; sans période en cours ou à venir, aucun abonnement', () => {
    expect(patronOf(periods ?? [], orders('2026-12-01T00:00:00Z'), now)?.cancellable).toBe(false);
    expect(patronOf(periods ?? [], orders(null, '2026-12-01T00:00:00Z'), now)?.cancellable).toBe(
      false,
    );
    expect(patronOf([], [], now)).toBeNull();
    expect(parseOrders([{ id: 1 }])).toBeNull();
  });
});
