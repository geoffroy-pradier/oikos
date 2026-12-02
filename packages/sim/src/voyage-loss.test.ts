import { createHmac } from 'node:crypto';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { convoyLossRiskReductionBps, voyageLoss, voyageLossRiskBps } from './voyage-loss';

const bps = fc.oneof(fc.constantFrom(0, 1, 9_999, 10_000), fc.integer({ min: 0, max: 10_000 }));
const seed = fc.oneof(
  fc.string({ minLength: 1, maxLength: 64 }),
  fc.stringMatching(/^[0-9a-f]{64}$/),
);
const draw = fc.record({ drawSeed: seed });
const WORLD = 'graine-du-monde-de-test';
/** Graines des voyages d'un monde, comme le moteur les dérive (`voyageLossSeed`, HMAC-SHA-256, #1107). */
const seedOf = (worldSeed: string, worldRank: number) =>
  createHmac('sha256', worldSeed).update(`voyage-loss:${worldRank}`).digest('hex');

describe('risque de perte fixé au départ', () => {
  it('exemples : la route seule par temps calme, majorée pendant une tempête, borné à 10 000', () => {
    expect(voyageLossRiskBps({ routeRiskBps: 0, stormRiskBps: 0, storm: true })).toBe(0);
    expect(voyageLossRiskBps({ routeRiskBps: 300, stormRiskBps: 1_200, storm: false })).toBe(300);
    expect(voyageLossRiskBps({ routeRiskBps: 300, stormRiskBps: 1_200, storm: true })).toBe(1_500);
    expect(voyageLossRiskBps({ routeRiskBps: 9_000, stormRiskBps: 5_000, storm: true })).toBe(
      10_000,
    );
  });

  it('propriété : min(10 000, route + tempête si tempête), entier, jamais sous le risque de la route', () => {
    fc.assert(
      fc.property(bps, bps, fc.boolean(), (routeRiskBps, stormRiskBps, storm) => {
        const risk = voyageLossRiskBps({ routeRiskBps, stormRiskBps, storm });
        expect(risk).toBe(Math.min(10_000, routeRiskBps + (storm ? stormRiskBps : 0)));
        expect(Number.isSafeInteger(risk) && risk >= routeRiskBps && risk <= 10_000).toBe(true);
      }),
    );
  });

  it('refuse un risque hors des points de base entiers', () => {
    for (const bad of [-1, 10_001, 0.5, Number.NaN]) {
      expect(() => voyageLossRiskBps({ routeRiskBps: bad, stormRiskBps: 0, storm: false })).toThrow(
        RangeError,
      );
      expect(() => voyageLossRiskBps({ routeRiskBps: 0, stormRiskBps: bad, storm: false })).toThrow(
        RangeError,
      );
    }
  });
});

describe('escorte : réduction du risque par la meilleure galère du convoi (#740)', () => {
  /** Vrai si `risk` est exactement ⌈base × (10 000 − réduction) ÷ 10 000⌉, vérifié en entiers longs. */
  const isCeiling = (risk: number, base: number, reduction: number) => {
    const exact = BigInt(base) * BigInt(10_000 - reduction);
    return BigInt(risk) * 10_000n >= exact && (BigInt(risk) - 1n) * 10_000n < exact;
  };

  it('exemples : réduction en points de base du risque, arrondie au point supérieur', () => {
    const risk = (escortReductionBps: number, storm = false) =>
      voyageLossRiskBps({ routeRiskBps: 300, stormRiskBps: 1_200, storm, escortReductionBps });
    expect([risk(0), risk(5_000), risk(5_000, true), risk(10_000, true)]).toEqual([
      300, 150, 750, 0,
    ]);
    // 300 × 0,0001 = 0,03 : un risque non nul le reste tant que la réduction n'est pas pleine.
    expect([risk(9_999), risk(3_333)]).toEqual([1, 201]);
    // Le risque borné à 10 000 est réduit après la borne.
    expect(
      voyageLossRiskBps({
        routeRiskBps: 9_000,
        stormRiskBps: 5_000,
        storm: true,
        escortReductionBps: 2_500,
      }),
    ).toBe(7_500);
  });

  it('propriété : ⌈risque × (10 000 − réduction) ÷ 10 000⌉, jamais au-dessus du risque sans escorte', () => {
    fc.assert(
      fc.property(bps, bps, fc.boolean(), bps, (routeRiskBps, stormRiskBps, storm, reduction) => {
        const base = voyageLossRiskBps({ routeRiskBps, stormRiskBps, storm });
        const risk = voyageLossRiskBps({
          routeRiskBps,
          stormRiskBps,
          storm,
          escortReductionBps: reduction,
        });
        expect(isCeiling(risk, base, reduction)).toBe(true);
        expect(Number.isSafeInteger(risk) && risk >= 0 && risk <= base).toBe(true);
        // Aucune réduction : le risque d'avant l'escorte. Pleine : aucun risque. Un risque non nul le reste sinon.
        if (reduction === 0) expect(risk).toBe(base);
        if (reduction === 10_000) expect(risk).toBe(0);
        if (base > 0 && reduction < 10_000) expect(risk).toBeGreaterThan(0);
      }),
    );
  });

  it('propriété : la meilleure galère seule compte, et une meilleure réduit au moins autant', () => {
    fc.assert(
      fc.property(fc.array(bps, { maxLength: 6 }), bps, bps, (galleys, extra, routeRiskBps) => {
        const best = convoyLossRiskReductionBps(galleys);
        expect(best).toBe(galleys.length === 0 ? 0 : Math.max(...galleys));
        const risk = (reductions: number[]) =>
          voyageLossRiskBps({
            routeRiskBps,
            stormRiskBps: 0,
            storm: false,
            escortReductionBps: convoyLossRiskReductionBps(reductions),
          });
        // Une galère de plus ne rend jamais le voyage plus risqué ; moins bonne que la meilleure, elle n'y change rien.
        expect(risk([...galleys, extra])).toBeLessThanOrEqual(risk(galleys));
        if (extra <= best) expect(risk([...galleys, extra])).toBe(risk(galleys));
      }),
    );
  });

  it('propriété : une cargaison escortée n’est jamais perdue quand elle ne l’aurait pas été sans escorte', () => {
    fc.assert(
      fc.property(draw, bps, bps, (voyage, routeRiskBps, reduction) => {
        const riskBps = (escortReductionBps: number) =>
          voyageLossRiskBps({ routeRiskBps, stormRiskBps: 0, storm: false, escortReductionBps });
        if (voyageLoss({ ...voyage, riskBps: riskBps(reduction) }))
          expect(voyageLoss({ ...voyage, riskBps: riskBps(0) })).toBe(true);
      }),
    );
  });

  it('refuse une réduction hors des points de base entiers', () => {
    for (const bad of [-1, 10_001, 0.5, Number.NaN]) {
      expect(() =>
        voyageLossRiskBps({
          routeRiskBps: 0,
          stormRiskBps: 0,
          storm: false,
          escortReductionBps: bad,
        }),
      ).toThrow(RangeError);
      expect(() => convoyLossRiskReductionBps([0, bad])).toThrow(RangeError);
    }
  });
});

describe('tirage de la perte à l’arrivée', () => {
  it('propriété : risque nul, jamais de perte ; risque plein, toujours', () => {
    fc.assert(
      fc.property(draw, (voyage) => {
        expect(voyageLoss({ ...voyage, riskBps: 0 })).toBe(false);
        expect(voyageLoss({ ...voyage, riskBps: 10_000 })).toBe(true);
      }),
    );
  });

  it('propriété : déterministe pour une graine, et croissant avec le risque', () => {
    fc.assert(
      fc.property(draw, bps, bps, (voyage, a, b) => {
        const [low, high] = a <= b ? [a, b] : [b, a];
        expect(voyageLoss({ ...voyage, riskBps: a })).toBe(voyageLoss({ ...voyage, riskBps: a }));
        // Un seul tirage comparé au risque : ce qu'un risque faible perd, un risque plus fort le perd aussi.
        if (voyageLoss({ ...voyage, riskBps: low }))
          expect(voyageLoss({ ...voyage, riskBps: high })).toBe(true);
      }),
    );
  });

  it('propriété : il existe un seuil, l’issue change exactement une fois de 0 à 10 000', () => {
    fc.assert(
      fc.property(draw, (voyage) => {
        const outcomes = [0, 1, 2_500, 5_000, 7_500, 9_999, 10_000].map((riskBps) =>
          voyageLoss({ ...voyage, riskBps }),
        );
        const changes = outcomes.filter((lost, i) => i > 0 && lost !== outcomes[i - 1]).length;
        expect(changes).toBe(1);
      }),
    );
  });

  it('propriété : même entrée, même issue, quel que soit l’ordre des tirages (aucun état caché)', () => {
    fc.assert(
      fc.property(fc.array(fc.tuple(seed, bps), { minLength: 2, maxLength: 32 }), (voyages) => {
        // Les arrivées d'un tick tirent les mêmes voyages, pas forcément dans le même ordre.
        const outcome = ([drawSeed, riskBps]: [string, number]) =>
          voyageLoss({ drawSeed, riskBps });
        expect([...voyages].reverse().map(outcome).reverse()).toEqual(voyages.map(outcome));
      }),
    );
  });

  it('valeurs de référence, figées : le tirage ne change pas d’une version à l’autre', () => {
    // Tirages (0 à 9 999) des voyages de rang 1, 2, 3 et 7 dans ce monde : 8 593, 1 815, 2 895, 7 614 (#1107).
    const lost = (worldRank: number, riskBps: number) =>
      voyageLoss({ drawSeed: seedOf(WORLD, worldRank), riskBps });
    expect([lost(1, 8_593), lost(1, 8_594)]).toEqual([false, true]);
    expect([lost(2, 1_815), lost(2, 1_816)]).toEqual([false, true]);
    expect([lost(3, 2_895), lost(3, 2_896)]).toEqual([false, true]);
    expect([lost(7, 7_614), lost(7, 7_615)]).toEqual([false, true]);
  });

  // 100 000 rangs consécutifs, ceux d'un monde : la part perdue suit le risque, rang par rang comme par paires voisines.
  const RANKS = Array.from({ length: 100_000 }, (_, i) => i + 1);
  // Graines dérivées une fois, à la collecte : 300 000 HMAC ne comptent pas dans le temps d'un test.
  const WORLDS = [WORLD, 'ff451407cefa4468a5d0843aa9e60112', 'graine-simulateur-a'];
  const SEEDS = new Map(WORLDS.map((w) => [w, RANKS.map((worldRank) => seedOf(w, worldRank))]));
  /** Vrai si `count` succès sur `RANKS.length` essais sont à moins de quatre écarts types de la probabilité `p`. */
  const near = (count: number, p: number, trials = RANKS.length) =>
    Math.abs(count - p * trials) < 4 * Math.sqrt(p * (1 - p) * trials);

  it('fréquence : sur 100 000 voyages d’un monde, la part perdue est à moins de quatre écarts types du risque', () => {
    // Les routes de la configuration vont de 9 à 27 points par traversée, 37 et plus sous la tempête (5.5).
    for (const riskBps of [1, 9, 12, 27, 30, 100, 2_500, 5_000, 9_000, 9_999]) {
      const lost = (SEEDS.get(WORLD) ?? []).filter((drawSeed) =>
        voyageLoss({ drawSeed, riskBps }),
      ).length;
      expect(near(lost, riskBps / 10_000), `${lost} pertes à ${riskBps} points`).toBe(true);
    }
  });

  it('fréquence : des rangs voisins tirent indépendamment, dans plusieurs mondes', () => {
    for (const worldSeed of WORLDS) {
      const seeds = SEEDS.get(worldSeed) ?? [];
      for (const riskBps of [27, 5_000]) {
        const p = riskBps / 10_000;
        const lost = seeds.map((drawSeed) => voyageLoss({ drawSeed, riskBps }));
        const both = lost.filter((each, i) => i > 0 && each && lost[i - 1]).length;
        // Deux voisins perdus ensemble avec la probabilité p², comme deux tirages indépendants.
        expect(near(lost.filter(Boolean).length, p), `${worldSeed} à ${riskBps} points`).toBe(true);
        expect(
          near(both, p * p, RANKS.length - 1),
          `voisins, ${worldSeed} à ${riskBps} points`,
        ).toBe(true);
      }
    }
  });

  it('refuse un risque hors bornes et un tirage sans graine', () => {
    for (const riskBps of [-1, 10_001, 0.5, Number.NaN])
      expect(() => voyageLoss({ drawSeed: WORLD, riskBps })).toThrow(RangeError);
    expect(() => voyageLoss({ drawSeed: '', riskBps: 0 })).toThrow(RangeError);
  });
});
