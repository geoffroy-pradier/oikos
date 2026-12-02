import type { GameConfig } from '@oikos/config';
import { describe, expect, it } from 'vitest';
import { merchantCrossings } from './merchant-crossings';
import { TEST_CONFIG } from './test-config';

// Décision de `admin.scheduleConfig` sur les escales (#1151, 5.5), sans base. La version en vigueur est la configuration
// de test : le phénicien achète l'huile jusqu'à 34 oboles (30 × 11 500 pb), le pontique vend le blé dès 6 (6 × 9 000 pb).
const inForce = TEST_CONFIG.config;
const only = (offers: Rule[]): GameConfig => ({
  ...inForce,
  merchants: {
    planningLeadDays: 2,
    models: { solo: { probabilityBps: 0, minDays: 1, maxDays: 1, offers } },
  },
});
type Rule = ReturnType<typeof rule>;
const rule = (goodId: string, side: 'buy' | 'sell', bps: number) => ({
  goodId,
  side,
  minQuantity: 1,
  maxQuantity: 1,
  minPriceBps: bps,
  maxPriceBps: bps,
});

describe('merchantCrossings (#1151)', () => {
  it('compare la version aux offres ouvertes, dans les deux sens ; à prix égal, rien', () => {
    const next = only([rule('figs', 'buy', 20_000), rule('honey', 'sell', 5_000)]);
    const open = (figs: number, honey: number) => [
      { goodId: 'figs', side: 'sell' as const, priceOboles: figs },
      { goodId: 'honey', side: 'buy' as const, priceOboles: honey },
    ];
    // Figues achetées 20, miel vendu 15.
    expect(merchantCrossings(next, inForce, open(20, 15), false)).toEqual([]);
    expect(merchantCrossings(next, inForce, open(19, 16), false)).toEqual(['figs', 'honey']);
    expect(merchantCrossings(next, inForce, open(19, 15), false)).toEqual(['figs']);
    // Sans marchand, la version n'achète ni ne vend rien.
    const bare: GameConfig = { ...inForce, merchants: undefined };
    expect(merchantCrossings(bare, inForce, open(1, 99), true)).toEqual([]);
  });

  it('une clôture échue pas encore enregistrée planifiera sous la version en vigueur : ses prix extrêmes comptent', () => {
    // Blé acheté jusqu'à 9 : au-dessus de la vente la moins chère du pontique en vigueur (6).
    const next = only([rule('wheat', 'buy', 15_000)]);
    expect(merchantCrossings(next, inForce, [], false)).toEqual([]);
    expect(merchantCrossings(next, inForce, [], true)).toEqual(['wheat']);
    // Blé acheté jusqu'à 6 : au plus le prix de vente en vigueur.
    expect(merchantCrossings(only([rule('wheat', 'buy', 10_000)]), inForce, [], true)).toEqual([]);
  });
});
