import type { GameConfig } from '@oikos/config';
import type { MerchantPrice } from '@oikos/sim';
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

  it('sous une clôture en attente, seuls comptent les marchands en vigueur à probabilité positive, seuls à planifier (#1518)', () => {
    // La marche à suivre de 5.5 : la version en vigueur met à zéro la probabilité d'escale, puis la suivante change les prix.
    // `planning` : les marchands en vigueur qui planifient encore, à une chance sur dix mille ; les autres, à zéro.
    const planning = (...ids: string[]): GameConfig => ({
      ...inForce,
      merchants: {
        planningLeadDays: 2,
        models: Object.fromEntries(
          Object.entries(inForce.merchants?.models ?? {}).map(([id, model]) => [
            id,
            model && { ...model, probabilityBps: ids.includes(id) ? 1 : 0 },
          ]),
        ),
      },
    });
    const next = only([rule('wheat', 'buy', 15_000), rule('olive_oil', 'sell', 10_000)]);
    const pending = (config: GameConfig, open: MerchantPrice[] = []) =>
      merchantCrossings(next, config, open, true);
    expect(pending(planning())).toEqual([]);
    // Le pontique vend le blé dès 6, sous l'achat à 9 ; le phénicien achète l'huile jusqu'à 34, au-dessus de la vente à 30.
    expect(pending(planning('pontic'))).toEqual(['wheat']);
    expect(pending(planning('phoenician'))).toEqual(['olive_oil']);
    // Une escale ouverte compte, elle, quelle que soit la probabilité en vigueur.
    expect(pending(planning(), [{ goodId: 'wheat', side: 'sell', priceOboles: 6 }])).toEqual([
      'wheat',
    ]);
  });
});
