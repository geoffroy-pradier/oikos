import { describe, expect, it } from 'vitest';
import { domainEventSchema } from './events';
import {
  SHOP_CANCEL_SUBSCRIPTION_ERROR_CODES,
  SHOP_CHECKOUT_ERROR_CODES,
  shopCancelSubscriptionInputSchema,
  shopCancelSubscriptionOutputSchema,
  SHOP_RULES_COLUMNS,
  shopCheckoutInputSchema,
  shopCheckoutOutputSchema,
  shopRulesRowSchema,
} from './shop';

describe('lecture public.shop_rules (#1398)', () => {
  // La ligne que rend la vue pour la configuration initiale (pgTAP 1398_shop_rules).
  const row = {
    offers: [
      { id: 'patron_month', priceCents: 499, grants: ['patron'], durationDays: 30 },
      { id: 'blazon_star', priceCents: 300, grants: ['blazon_star'], durationDays: null },
    ],
    donation_min_cents: 100,
    donation_max_cents: 10_000,
  };

  it('les offres en vigueur et les bornes du don, en centimes entiers', () => {
    expect(shopRulesRowSchema.parse(row)).toEqual(row);
    expect(SHOP_RULES_COLUMNS).toEqual(['offers', 'donation_min_cents', 'donation_max_cents']);
  });

  it('rien en vente et don fermé : liste vide, bornes nulles ensemble ; bornes égales admises', () => {
    const closed = { offers: [], donation_min_cents: null, donation_max_cents: null };
    expect(shopRulesRowSchema.parse(closed)).toEqual(closed);
    expect(
      shopRulesRowSchema.safeParse({ ...row, donation_min_cents: 1, donation_max_cents: 1 })
        .success,
    ).toBe(true);
  });

  it('une clé ajoutée plus tard par la base est ignorée, jamais rendue (ADR 0006)', () => {
    const later = {
      ...row,
      offers: [{ ...row.offers[0], badge: 'new' }],
      shop_note: 'later',
    };
    expect(shopRulesRowSchema.parse(later)).toEqual({ ...row, offers: [row.offers[0]] });
  });

  it('refuse un montant décimal, nul, en texte ou hors bornes, et des bornes incohérentes', () => {
    const offer = row.offers[0];
    for (const bad of [
      { ...row, offers: [{ ...offer, priceCents: 4.99 }] },
      { ...row, offers: [{ ...offer, priceCents: 0 }] },
      { ...row, offers: [{ ...offer, priceCents: '499' }] },
      { ...row, offers: [{ ...offer, priceCents: 100_001 }] },
      { ...row, offers: [{ ...offer, durationDays: 0 }] },
      { ...row, offers: [{ ...offer, durationDays: 30.5 }] },
      { ...row, offers: [{ ...offer, grants: [] }] },
      { ...row, offers: [{ ...offer, id: 'Patron month' }] },
      { ...row, offers: null },
      { ...row, donation_min_cents: 99.5 },
      { ...row, donation_min_cents: null },
      { ...row, donation_max_cents: null },
      { ...row, donation_min_cents: 10_001 },
      { ...row, donation_min_cents: 0 },
    ])
      expect(shopRulesRowSchema.safeParse(bad).success).toBe(false);
  });
});

describe('shop.checkout (#751)', () => {
  it('une offre et le prix vu, en centimes entiers, et rien de plus', () => {
    const valid = { offerId: 'patron_month', priceCents: 499 };
    expect(shopCheckoutInputSchema.parse(valid)).toEqual(valid);
    for (const bad of [
      { offerId: 'patron_month' },
      { priceCents: 499 },
      { ...valid, priceCents: 4.99 },
      { ...valid, priceCents: 0 },
      { ...valid, priceCents: '499' },
      { ...valid, offerId: 'Patron month' },
      { ...valid, userId: '00000000-0000-4000-8000-000000000001' },
      { ...valid, quantity: 2 },
    ])
      expect(shopCheckoutInputSchema.safeParse(bad).success).toBe(false);
  });

  it('rend la commande ouverte et une adresse http(s) de paiement', () => {
    const orderId = '01900000-0000-7000-8000-000000000751';
    expect(
      shopCheckoutOutputSchema.safeParse({ orderId, checkoutUrl: 'http://127.0.0.1:8787/pay' })
        .success,
    ).toBe(true);
    expect(
      shopCheckoutOutputSchema.safeParse({ orderId, checkoutUrl: 'javascript:alert(1)' }).success,
    ).toBe(false);
  });

  it('le contrat documente ses six refus, et eux seuls (le comportement est testé par l’API)', () => {
    expect([...SHOP_CHECKOUT_ERROR_CODES].sort()).toEqual([
      'ADULTS_ONLY',
      'ALREADY_OWNED',
      'ALREADY_SUBSCRIBED',
      'OFFER_NOT_FOUND',
      'PRICE_CHANGED',
      'SHOP_CLOSED',
    ]);
  });

  it('événements de la boutique', () => {
    const ids = {
      orderId: '01900000-0000-7000-8000-000000000751',
      userId: '00000000-0000-4000-8000-000000000751',
    };
    for (const event of [
      {
        type: 'ShopOrderOpened',
        payload: { ...ids, offerId: 'patron_month', priceCents: 499 },
      },
      { type: 'ShopOrderSettled', payload: { ...ids, status: 'paid' } },
      {
        type: 'EntitlementGranted',
        payload: {
          ...ids,
          entitlement: 'patron',
          startsAt: '2026-12-02T10:00:00.000Z',
          endsAt: null,
        },
      },
      { type: 'SubscriptionRenewalFailed', payload: ids },
      { type: 'SubscriptionCancelled', payload: { ...ids, endsAt: '2027-01-01T10:00:00.000Z' } },
    ])
      expect(domainEventSchema.parse(event)).toEqual(event);
    expect(
      domainEventSchema.safeParse({
        type: 'ShopOrderSettled',
        payload: { ...ids, status: 'refunded' },
      }).success,
    ).toBe(false);
  });
});

describe('shop.cancelSubscription (#752)', () => {
  it('ne prend aucune entrée : ni commande, ni compte, ni date', () => {
    expect(shopCancelSubscriptionInputSchema.parse({})).toEqual({});
    for (const bad of [
      { orderId: '01900000-0000-7000-8000-000000000752' },
      { userId: '00000000-0000-4000-8000-000000000752' },
      { at: '2026-12-02T10:00:00.000Z' },
    ])
      expect(shopCancelSubscriptionInputSchema.safeParse(bad).success).toBe(false);
  });

  it('rend la fin du droit, nulle sans période, et ses deux refus', () => {
    for (const endsAt of ['2027-01-01T10:00:00.000Z', null])
      expect(shopCancelSubscriptionOutputSchema.parse({ endsAt })).toEqual({ endsAt });
    expect(shopCancelSubscriptionOutputSchema.safeParse({ endsAt: 'demain' }).success).toBe(false);
    expect([...SHOP_CANCEL_SUBSCRIPTION_ERROR_CODES].sort()).toEqual([
      'NO_SUBSCRIPTION',
      'SHOP_CLOSED',
    ]);
  });
});
