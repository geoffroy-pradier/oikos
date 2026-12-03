import { describe, expect, it } from 'vitest';
import {
  counterOutcome,
  freeStock,
  groupVisits,
  marketTotal,
  parseDialogues,
  parseNegotiationRules,
  parseOffers,
  roundsLeft,
  roundsPlayed,
  tradeLimit,
} from './merchants';

const offer = (extra = {}) => ({
  id: 'o1',
  visit_id: 'v1',
  model: 'phoenician',
  city_id: 'c1',
  ends_at: '2999-01-03T00:00:00+00:00',
  good_id: 'olive_oil',
  side: 'buy',
  price_oboles: 12,
  quantity: 100,
  remaining: 60,
  ...extra,
});

describe('lectures des marchands (#747)', () => {
  it('lit les offres et refuse une ligne illisible, sans la prendre pour « aucune escale »', () => {
    expect(parseOffers([offer()])?.[0]).toMatchObject({
      visitId: 'v1',
      priceOboles: 12,
      remaining: 60,
    });
    expect(parseOffers([])).toEqual([]);
    expect(parseOffers([offer({ side: 'swap' })])).toBeNull();
    expect(parseOffers([offer({ price_oboles: 0 })])).toBeNull();
    expect(parseOffers([offer({ remaining: 1.5 })])).toBeNull();
  });

  it('range les offres par escale, la plus proche de sa fin d’abord', () => {
    const offers = parseOffers([
      offer({ id: 'o2', visit_id: 'v2', ends_at: '2999-01-02T00:00:00+00:00' }),
      offer({ id: 'o3', good_id: 'tin', side: 'sell' }),
      offer(),
    ]);
    const visits = groupVisits(offers ?? []);
    expect(visits.map((v) => v.id)).toEqual(['v2', 'v1']);
    expect(visits[1]?.offers.map((o) => o.id)).toEqual(['o1', 'o3']);
  });

  it('calcule le total, et le refuse au-delà des entiers sûrs', () => {
    expect(marketTotal(12, 5)).toBe(60);
    expect(marketTotal(Number.MAX_SAFE_INTEGER, 2)).toBeNull();
  });

  it('distingue l’issue d’une contre-offre pour le texte du marchand', () => {
    expect(counterOutcome({ outcome: 'accepted', nextPriceOboles: null })).toBe('accepted');
    expect(counterOutcome({ outcome: 'refused', nextPriceOboles: 9 })).toBe('refused');
    expect(counterOutcome({ outcome: 'refused', nextPriceOboles: null })).toBe('lastRound');
  });

  it('retient le dernier dialogue de chaque offre, proposition comprise', () => {
    const row = (extra = {}) => ({
      id: 'd1',
      offer_id: 'o1',
      status: 'answered',
      reply: 'Voyons cela.',
      price_oboles: 10,
      quantity: 4,
      refusal: null,
      created_at: '2999-01-01T10:00:00+00:00',
      ...extra,
    });
    const read = parseDialogues([
      row(),
      row({
        id: 'd2',
        created_at: '2999-01-01T11:00:00+00:00',
        price_oboles: null,
        quantity: null,
        reply: null,
        refusal: 'AI_UNAVAILABLE',
      }),
    ]);
    expect(read?.get('o1')).toMatchObject({ id: 'd2', proposal: null, refusal: 'AI_UNAVAILABLE' });
    expect(parseDialogues([row()])?.get('o1')?.proposal).toEqual({ priceOboles: 10, quantity: 4 });
    expect(parseDialogues([row({ refusal: 'OTHER' })])).toBeNull();
  });

  it('lit le stock libre d’un bien dans une cité, réservations déduites', () => {
    const rows = [
      { city_id: 'c1', good_id: 'tin', quantity: 30, reserved: 10 },
      { city_id: 'c1', good_id: 'tin', quantity: 5, reserved: 0 },
      { city_id: 'c2', good_id: 'tin', quantity: 99, reserved: 0 },
    ];
    expect(freeStock(rows, 'c1', 'tin')).toBe(25);
    expect(freeStock(rows, 'c1', 'wheat')).toBe(0);
    expect(freeStock([{ city_id: 'c1' }], 'c1', 'tin')).toBeNull();
  });

  it('borne la quantité par le reste, le stock libre qu’on vend ou la trésorerie qu’on dépense', () => {
    const buys = { side: 'buy', remaining: 60 } as const;
    const sells = { side: 'sell', remaining: 60 } as const;
    expect(tradeLimit(buys, 13, 25, 0)).toBe(25);
    expect(tradeLimit(buys, 13, 99, 0)).toBe(60);
    expect(tradeLimit(buys, 13, null, null)).toBe(60);
    expect(tradeLimit(sells, 30, 0, 600)).toBe(20);
    expect(tradeLimit(sells, 30, 0, 29)).toBe(0);
    expect(tradeLimit(sells, 30, 0, null)).toBe(60);
  });

  it('lit si le dialogue est ouvert et les tours par jour, et rien d’autre (#1233)', () => {
    expect(parseNegotiationRules({ dialogue_open: true, rounds_per_day: 3 })).toEqual({
      dialogueOpen: true,
      roundsPerDay: 3,
    });
    expect(parseNegotiationRules({ dialogue_open: false, rounds_per_day: null })).toEqual({
      dialogueOpen: false,
      roundsPerDay: null,
    });
    // Aucune version en vigueur : ni dialogue, ni négociation, comme l'API.
    expect(parseNegotiationRules(null)).toEqual({ dialogueOpen: false, roundsPerDay: null });
    expect(parseNegotiationRules({ dialogue_open: 'true', rounds_per_day: 3 })).toBeNull();
    expect(parseNegotiationRules({ dialogue_open: true, rounds_per_day: 0 })).toBeNull();
    expect(parseNegotiationRules({ dialogue_open: true, rounds_per_day: 2.5 })).toBeNull();
    expect(parseNegotiationRules({ rounds_per_day: 3 })).toBeNull();
  });

  it('compte les tours joués ce jour par la maison sur l’offre, et ceux qui restent, jamais négatifs', () => {
    const row = (rounds: number, extra = {}) => ({
      house_id: 'h1',
      offer_id: 'o1',
      rounds,
      ...extra,
    });
    expect(roundsPlayed([], 'h1', 'o1')).toBe(0);
    expect(
      roundsPlayed([row(2), row(5, { offer_id: 'o2' }), row(7, { house_id: 'h2' })], 'h1', 'o1'),
    ).toBe(2);
    expect(roundsPlayed([row(-1)], 'h1', 'o1')).toBeNull();
    expect(roundsPlayed([row(1.5)], 'h1', 'o1')).toBeNull();
    expect(roundsPlayed([{ offer_id: 'o1', rounds: 1 }], 'h1', 'o1')).toBeNull();
    expect(roundsLeft(3, 0)).toBe(3);
    expect(roundsLeft(3, 2)).toBe(1);
    expect(roundsLeft(3, 3)).toBe(0);
    expect(roundsLeft(2, 3)).toBe(0);
    expect(roundsLeft(null, 0)).toBeNull();
    expect(roundsLeft(3, null)).toBeNull();
  });
});
