import { describe, expect, it } from 'vitest';
import { domainEventSchema } from './events';
import {
  SHOP_CANCEL_SUBSCRIPTION_ERROR_CODES,
  SHOP_CHECKOUT_ERROR_CODES,
  shopCancelSubscriptionInputSchema,
  shopCancelSubscriptionOutputSchema,
  shopCheckoutInputSchema,
  shopCheckoutOutputSchema,
} from './shop';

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

  it('le contrat documente ses quatre refus, et eux seuls (le comportement est testé par l’API)', () => {
    expect([...SHOP_CHECKOUT_ERROR_CODES].sort()).toEqual([
      'ADULTS_ONLY',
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
