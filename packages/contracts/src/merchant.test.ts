import { describe, expect, it } from 'vitest';
import { domainEventSchema } from './events';
import { merchantTradeEventSchema, merchantTradeInputSchema } from './merchant';

describe('merchant.trade', () => {
  const valid = {
    offerId: '01900000-0000-7000-8000-0000000000e1',
    quantity: 5,
    expectedPriceOboles: 30,
  };
  const ok = (input: unknown) => merchantTradeInputSchema.safeParse(input).success;

  it('offre, quantité et prix vu, entiers positifs ; la maison est celle du compte', () => {
    expect(ok(valid)).toBe(true);
    for (const quantity of [0, -1, 1.5, 1_000_001, '5'])
      expect([quantity, ok({ ...valid, quantity })]).toEqual([quantity, false]);
    for (const expectedPriceOboles of [0, -1, 2.5, Number.MAX_SAFE_INTEGER + 1])
      expect([expectedPriceOboles, ok({ ...valid, expectedPriceOboles })]).toEqual([
        expectedPriceOboles,
        false,
      ]);
    expect(ok({ ...valid, offerId: 'offre' })).toBe(false);
    expect(ok({ offerId: valid.offerId, quantity: 5 })).toBe(false);
    expect(ok({ ...valid, houseId: '01900000-0000-7000-8000-0000000000a1' })).toBe(false);
  });

  it('MerchantTrade se relit tel qu’il est écrit, par son schéma comme par l’union', () => {
    const traded = {
      type: 'MerchantTrade' as const,
      payload: {
        offerId: valid.offerId,
        visitId: '01900000-0000-7000-8000-0000000000d1',
        cityId: '01900000-0000-7000-8000-000000000101',
        houseId: '01900000-0000-7000-8000-0000000000a1',
        goodId: 'olive_oil',
        side: 'buy' as const,
        quantity: 5,
        priceOboles: 30,
        oboles: 150,
      },
    };
    expect(merchantTradeEventSchema.parse(traded)).toEqual(traded);
    expect(domainEventSchema.parse(traded)).toEqual(traded);
    expect(
      merchantTradeEventSchema.safeParse({
        ...traded,
        payload: { ...traded.payload, side: 'lend' },
      }).success,
    ).toBe(false);
  });
});
