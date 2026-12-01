import { describe, expect, it } from 'vitest';
import { domainEventSchema } from './events';
import {
  merchantCounterOfferEventSchema,
  merchantCounterOfferInputSchema,
  merchantCounterOfferOutputSchema,
  merchantDialogueSubmittedEventSchema,
  merchantSubmitDialogueInputSchema,
  merchantTradeEventSchema,
  merchantTradeInputSchema,
} from './merchant';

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

describe('merchant.counterOffer (#745)', () => {
  const valid = { offerId: '01900000-0000-7000-8000-0000000000e1', quantity: 5, priceOboles: 33 };
  const ok = (input: unknown) => merchantCounterOfferInputSchema.safeParse(input).success;

  it('offre, quantité et prix proposé, entiers positifs, d’un montant sûr', () => {
    expect(ok(valid)).toBe(true);
    for (const priceOboles of [0, -1, 2.5, '33', Number.MAX_SAFE_INTEGER + 1])
      expect([priceOboles, ok({ ...valid, priceOboles })]).toEqual([priceOboles, false]);
    expect(ok({ ...valid, quantity: 0 })).toBe(false);
    expect(ok({ ...valid, quantity: 1, priceOboles: Number.MAX_SAFE_INTEGER })).toBe(true);
    expect(ok({ ...valid, quantity: 2, priceOboles: Number.MAX_SAFE_INTEGER })).toBe(false);
    expect(ok({ ...valid, expectedPriceOboles: 30 })).toBe(false);
    expect(ok({ ...valid, houseId: '01900000-0000-7000-8000-0000000000a1' })).toBe(false);
  });

  it('réponse et événement : refus avec prix suivant, ou marché conclu', () => {
    const answer = {
      offerId: valid.offerId,
      visitId: '01900000-0000-7000-8000-0000000000d1',
      round: 1,
      quantity: 5,
      priceOboles: 40,
      outcome: 'refused' as const,
      nextPriceOboles: 31,
    };
    expect(
      merchantCounterOfferOutputSchema.safeParse({ ...answer, roundsLeft: 2, trade: null }).success,
    ).toBe(true);
    expect(
      merchantCounterOfferOutputSchema.safeParse({ ...answer, roundsLeft: -1, trade: null })
        .success,
    ).toBe(false);
    const event = {
      type: 'MerchantCounterOffer' as const,
      payload: { ...answer, houseId: '01900000-0000-7000-8000-0000000000a1' },
    };
    expect(merchantCounterOfferEventSchema.parse(event)).toEqual(event);
    expect(domainEventSchema.parse(event)).toEqual(event);
    expect(
      merchantCounterOfferEventSchema.safeParse({
        ...event,
        payload: { ...event.payload, outcome: 'maybe' },
      }).success,
    ).toBe(false);
  });
});

describe('merchant.submitDialogue (#746)', () => {
  const offerId = '01900000-0000-7000-8000-0000000000e1';
  const ok = (input: unknown) => merchantSubmitDialogueInputSchema.safeParse(input).success;

  it('une offre et un texte de 1 à 500 caractères, espaces rognés ; rien d’autre', () => {
    expect(ok({ offerId, text: 'trois amphores à 10 oboles' })).toBe(true);
    expect(merchantSubmitDialogueInputSchema.parse({ offerId, text: '  oui \n' }).text).toBe('oui');
    expect(ok({ offerId, text: '   ' })).toBe(false);
    expect(ok({ offerId, text: 'é'.repeat(500) })).toBe(true);
    expect(ok({ offerId, text: 'é'.repeat(501) })).toBe(false);
    expect(ok({ offerId: 'x', text: 'oui' })).toBe(false);
    expect(ok({ offerId, text: 'oui', priceOboles: 10 })).toBe(false);
  });

  it('l’événement ne porte ni texte ni réponse', () => {
    const houseId = '01900000-0000-7000-8000-0000000000a1';
    const event = {
      type: 'MerchantDialogueSubmitted' as const,
      payload: { houseId, offerId, dialogueId: '01900000-0000-7000-8000-0000000000d1' },
    };
    expect(merchantDialogueSubmittedEventSchema.parse(event)).toEqual(event);
    expect(domainEventSchema.parse(event)).toEqual(event);
    expect(
      merchantDialogueSubmittedEventSchema.safeParse({
        ...event,
        payload: { ...event.payload, text: 'trois amphores' },
      }).success,
    ).toBe(false);
  });
});
