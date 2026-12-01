import { describe, expect, it } from 'vitest';
import { hasRole, templeAsk, TEMPLE_EVERY } from './finance';

/*
 * Choix de la finance du banc (#764) : ce que le banc demande au temple.
 */
const RULES = {
  policyRateBps: 800,
  termDays: [7, 28, 14],
  principalCaps: [
    { minHonor: 0, maxPrincipal: 3_000 },
    { minHonor: 100, maxPrincipal: 8_000 },
  ],
};

describe('templeAsk', () => {
  it('demande le plafond du palier de Timè de la maison, pour la plus courte durée, au taux directeur', () => {
    expect(templeAsk(RULES, 0)).toEqual({ principal: 3_000, termDays: 7, rateBps: 800 });
    expect(templeAsk(RULES, 99)?.principal).toBe(3_000);
    expect(templeAsk(RULES, 100)?.principal).toBe(8_000);
  });

  it('ne demande rien sous le premier palier ni à plafonds nuls', () => {
    expect(templeAsk(RULES, -1)).toBeNull();
    expect(
      templeAsk({ ...RULES, principalCaps: [{ minHonor: 0, maxPrincipal: 0 }] }, 500),
    ).toBeNull();
  });
});

describe('hasRole', () => {
  it('désigne une maison sur `every`, au rang `offset`', () => {
    const ranks = Array.from({ length: 12 }, (_, rank) => rank).filter((rank) =>
      hasRole(rank, TEMPLE_EVERY, 1),
    );
    expect(ranks).toEqual([1, 5, 9]);
  });
});
