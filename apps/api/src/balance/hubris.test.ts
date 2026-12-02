import { describe, expect, it } from 'vitest';
import { omenOffering } from './hubris';

describe('offrande contre un présage (#765)', () => {
  const rules = {
    threshold: 3_000,
    leviedLiturgyWeight: 500,
    dailyDecay: 130,
    offeringReliefBps: 10_000,
  };

  it('l’excès sur le seuil moins une dérobade, les gains nets jusqu’à l’échéance et un point, à une obole le point', () => {
    // Jauge de 3 120, deux marchés tenus seuls (260 par jour, 130 au-delà du déclin), trois clôtures : 620 + 390 + 1.
    expect(omenOffering({ gauge: 3_120, daily: 260, days: 3, rules })).toBe(1_011);
    // Gains sous le déclin : seul l'excès compte, avec sa marge.
    expect(omenOffering({ gauge: 3_120, daily: 100, days: 3, rules })).toBe(621);
    // Jauge loin sous le seuil : l'offrande ne compte jamais d'excès négatif.
    expect(omenOffering({ gauge: 2_000, daily: 0, days: 3, rules })).toBe(1);
  });

  it('au taux de la configuration, arrondi au-dessus', () => {
    expect(
      omenOffering({
        gauge: 3_120,
        daily: 260,
        days: 3,
        rules: { ...rules, offeringReliefBps: 3_000 },
      }),
    ).toBe(Math.ceil((1_011 * 10_000) / 3_000));
  });
});
