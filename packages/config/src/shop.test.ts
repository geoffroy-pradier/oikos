import { describe, expect, it } from 'vitest';
import {
  COSMETIC_IDS,
  COSMETIC_SLOT,
  DONATION_OFFER_ID,
  INITIAL_CONFIG,
  SHOP_ENTITLEMENTS,
  validateConfig,
} from './index';

const base = () => structuredClone(INITIAL_CONFIG) as Record<string, unknown>;
const fieldsOf = (shop: unknown) => {
  const result = validateConfig({ ...base(), shop });
  return result.ok ? [] : [...new Set(result.errors.map((error) => error.split(':')[0]))];
};
const offer = (overrides: Record<string, unknown> = {}) => ({
  id: 'patron_month',
  priceCents: 499,
  grants: ['patron'],
  durationDays: 30,
  ...overrides,
});

describe('Boutique (9, #751)', () => {
  it('la configuration initiale : l’abonnement Mécène à 4,99 € pour 30 jours, puis les cosmétiques', () => {
    const result = validateConfig(INITIAL_CONFIG);
    if (!result.ok) throw new Error(result.errors.join('\n'));
    const cosmetic = (id: string, priceCents: number) =>
      offer({ id, priceCents, grants: [id], durationDays: null });
    expect(result.config.shop?.offers).toEqual([
      offer(),
      cosmetic('blazon_star', 300),
      cosmetic('blazon_lyre', 300),
      cosmetic('frame_laurel', 200),
      cosmetic('frame_gilded', 200),
    ]);
  });

  it('une version publiée avant la boutique reste lisible, sans offre', () => {
    const older = base();
    delete older['shop'];
    const result = validateConfig(older);
    if (!result.ok) throw new Error(result.errors.join('\n'));
    expect(result.config.shop).toBeUndefined();
  });

  it('prix en centimes entiers, dans des bornes', () => {
    expect(fieldsOf({ offers: [offer({ priceCents: 1 })] })).toEqual([]);
    expect(fieldsOf({ offers: [offer({ priceCents: 100_000 })] })).toEqual([]);
    for (const priceCents of [0, -499, 4.99, 100_001, '499', null])
      expect(fieldsOf({ offers: [offer({ priceCents })] })).toEqual(['shop.offers[0].priceCents']);
  });

  it('refuse un droit hors de la liste fermée, un droit en double ou aucun droit', () => {
    expect(SHOP_ENTITLEMENTS).toEqual(['patron', ...COSMETIC_IDS]);
    for (const grants of [['drachmas'], ['charis'], ['patron', 'speed_up']])
      expect(fieldsOf({ offers: [offer({ grants })] })[0]).toMatch(/^shop\.offers\[0\]\.grants/);
    expect(fieldsOf({ offers: [offer({ grants: ['patron', 'patron'] })] })).toEqual([
      'shop.offers[0].grants',
    ]);
    expect(fieldsOf({ offers: [offer({ grants: [] })] })).toEqual(['shop.offers[0].grants']);
  });

  it('refuse tout tirage au hasard : ni clé de chance, ni lot pondéré à la place d’un droit', () => {
    for (const extra of [
      { random: true },
      { odds: [5000, 5000] },
      { lootTable: [{ grant: 'patron', weightBps: 10 }] },
      { pick: 1 },
    ])
      expect(fieldsOf({ offers: [offer(extra)] })).toEqual(['shop.offers[0]']);
    expect(
      fieldsOf({ offers: [offer({ grants: [{ grant: 'patron', weightBps: 5000 }] })] }),
    ).toEqual(['shop.offers[0].grants[0]']);
    expect(fieldsOf({ offers: [], gacha: true })).toEqual(['shop']);
  });

  it('un abonnement a une durée, d’un jour à un an ; un droit sans fin n’est pas un abonnement', () => {
    expect(fieldsOf({ offers: [offer({ durationDays: null })] })).toEqual([
      'shop.offers[0].durationDays',
    ]);
    for (const durationDays of [0, 367, 1.5])
      expect(fieldsOf({ offers: [offer({ durationDays })] })).toEqual([
        'shop.offers[0].durationDays',
      ]);
    expect(fieldsOf({ offers: [offer({ durationDays: 366 })] })).toEqual([]);
  });

  it('chaque offre une fois, sous un identifiant court', () => {
    expect(fieldsOf({ offers: [offer(), offer()] })).toEqual(['shop.offers']);
    expect(fieldsOf({ offers: [offer({ id: 'Patron' })] })).toEqual(['shop.offers[0].id']);
    expect(fieldsOf({ offers: [] })).toEqual([]);
  });

  it('quotas d’IA d’un Mécène (#752) : relevés de 1 à 10 fois, jamais abaissés ; ×1 pour une version d’avant', () => {
    const result = validateConfig(INITIAL_CONFIG);
    if (!result.ok) throw new Error(result.errors.join('\n'));
    expect(result.config.shop?.patronAiQuotaBps).toBe(20_000);
    const older = validateConfig({ ...base(), shop: { offers: [offer()] } });
    if (!older.ok) throw new Error(older.errors.join('\n'));
    expect(older.config.shop?.patronAiQuotaBps).toBe(10_000);
    for (const patronAiQuotaBps of [10_000, 100_000])
      expect(fieldsOf({ patronAiQuotaBps, offers: [] })).toEqual([]);
    for (const patronAiQuotaBps of [9_999, 0, 100_001, 15_000.5, '20000', null])
      expect(fieldsOf({ patronAiQuotaBps, offers: [] })).toEqual(['shop.patronAiQuotaBps']);
  });
});

describe('Cosmétiques (9, #753)', () => {
  it('des blasons et des cadres, chacun à un emplacement, droits de la liste fermée', () => {
    expect(COSMETIC_IDS).toEqual(['blazon_star', 'blazon_lyre', 'frame_laurel', 'frame_gilded']);
    for (const cosmetic of COSMETIC_IDS)
      expect(COSMETIC_SLOT[cosmetic]).toBe(cosmetic.startsWith('frame_') ? 'frame' : 'blazon');
  });

  it('une offre de cosmétique accorde un droit sans fin, jamais pour une durée', () => {
    const cosmetic = offer({ id: 'frame_laurel', grants: ['frame_laurel'], durationDays: null });
    expect(fieldsOf({ offers: [cosmetic] })).toEqual([]);
    for (const grants of [['frame_laurel'], ['patron', 'blazon_lyre']])
      expect(fieldsOf({ offers: [offer({ grants, durationDays: 30 })] })).toEqual([
        'shop.offers[0].durationDays',
      ]);
    // Avec l'abonnement, qui exige une durée, un cosmétique ne se vend donc pas dans la même offre.
    expect(
      fieldsOf({ offers: [offer({ grants: ['patron', 'blazon_lyre'], durationDays: null })] }),
    ).toEqual(['shop.offers[0].durationDays']);
    expect(fieldsOf({ offers: [offer({ grants: ['frame_golden'] })] })[0]).toMatch(
      /^shop\.offers\[0\]\.grants/,
    );
  });
});

describe('Don à la cité (9, #753)', () => {
  const offers = [offer()];
  it('la configuration initiale : un don de 1 € à 100 €', () => {
    const result = validateConfig(INITIAL_CONFIG);
    if (!result.ok) throw new Error(result.errors.join('\n'));
    expect(result.config.shop?.donation).toEqual({ minCents: 100, maxCents: 10_000 });
    expect(fieldsOf({ offers })).toEqual([]);
  });

  it('bornes entières en centimes, la plus basse sous la plus haute ou égale', () => {
    expect(fieldsOf({ offers, donation: { minCents: 1, maxCents: 100_000 } })).toEqual([]);
    expect(fieldsOf({ offers, donation: { minCents: 500, maxCents: 500 } })).toEqual([]);
    expect(fieldsOf({ offers, donation: { minCents: 501, maxCents: 500 } })).toEqual([
      'shop.donation.maxCents',
    ]);
    for (const minCents of [0, 1.5, -100, '100'])
      expect(fieldsOf({ offers, donation: { minCents, maxCents: 500 } })).toEqual([
        'shop.donation.minCents',
      ]);
    expect(fieldsOf({ offers, donation: { minCents: 1, maxCents: 100_001 } })).toEqual([
      'shop.donation.maxCents',
    ]);
    expect(fieldsOf({ offers, donation: { minCents: 1, maxCents: 2, reward: 1 } })).toEqual([
      'shop.donation',
    ]);
  });

  it('aucune offre ne prend l’identifiant des dons, réservé à leurs commandes', () => {
    expect(DONATION_OFFER_ID).toBe('city_donation');
    const named = offer({ id: DONATION_OFFER_ID, grants: ['frame_laurel'], durationDays: null });
    expect(fieldsOf({ offers: [named] })).toEqual(['shop.offers[0].id']);
  });
});
