import { describe, expect, it } from 'vitest';
import { referenceOf } from './city';
import { liquidationPlan } from './strategy';

describe('vente de stock pour une liturgie (#1093)', () => {
  // Blé à 6 (vendu 3), huile à 30 (vendue 18), vin à 36 (vendu 21) dans la configuration initiale.
  const price = (good: string) => Math.max(1, Math.floor(referenceOf(good) * 0.6));
  const stocks = new Map([
    ['wheat', 1_000],
    ['olive_oil', 10],
    ['wine', 100],
  ]);

  it('rien ne manque : rien en vente', () => {
    expect(liquidationPlan(stocks, new Set(), 0)).toEqual([]);
    expect(liquidationPlan(stocks, new Set(), -50)).toEqual([]);
  });

  it('le bien hors de l’activité d’abord, puis la plus grande valeur ; de quoi couvrir le manque, taxe comptée', () => {
    // Le vin est un intrant : il passe en dernier ; le blé (6 000) avant l'huile (300).
    const plan = liquidationPlan(stocks, new Set(['wine']), 1_000);
    expect(plan).toEqual([['wheat', price('wheat'), Math.ceil(1_000 / (price('wheat') * 0.85))]]);
    const [[, unit = 0, quantity = 0] = []] = plan;
    expect(unit * quantity * 0.85).toBeGreaterThanOrEqual(1_000);
  });

  it('un stock épuisé passe au suivant, les intrants en dernier ; au-delà du stock, tout est en vente', () => {
    const plan = liquidationPlan(stocks, new Set(['wine']), 10_000_000);
    expect(plan).toEqual([
      ['wheat', price('wheat'), 1_000],
      ['olive_oil', price('olive_oil'), 10],
      ['wine', price('wine'), 100],
    ]);
  });
});
