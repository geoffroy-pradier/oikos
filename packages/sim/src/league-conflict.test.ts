import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { leagueConflictContributionDecision as decide } from './decree';

describe('contribution du trésor d’une ligue à un conflit (#1230)', () => {
  it('cas limites : trésor vidé tout entier, une obole de trop, trésor nul, montant ramené au maximum, modèle fermé', () => {
    expect(decide({ treasury: 600n, amountOboles: 600, maxOboles: 1000 })).toEqual({
      applied: true,
      spentOboles: 600,
      bounded: false,
    });
    expect(decide({ treasury: 599n, amountOboles: 600, maxOboles: 1000 })).toEqual({
      applied: false,
      reason: 'uncovered',
      capOboles: 599,
    });
    expect(decide({ treasury: 0n, amountOboles: 1, maxOboles: 1000 })).toEqual({
      applied: false,
      reason: 'uncovered',
      capOboles: 0,
    });
    expect(decide({ treasury: -5n, amountOboles: 1, maxOboles: 1000 })).toMatchObject({
      capOboles: 0,
    });
    expect(decide({ treasury: 700n, amountOboles: 900, maxOboles: 700 })).toEqual({
      applied: true,
      spentOboles: 700,
      bounded: true,
    });
    expect(decide({ treasury: 10n ** 20n, amountOboles: 600, maxOboles: undefined })).toEqual({
      applied: false,
      reason: 'model_closed',
    });
    for (const amountOboles of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1])
      expect(() => decide({ treasury: 1000n, amountOboles, maxOboles: 1000 })).toThrow(RangeError);
  });

  it('propriété : jamais plus que le trésor, le vote ni le maximum ; le trésor n’est jamais débiteur', () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 0n, max: 10n ** 16n }),
        fc.integer({ min: 1, max: Number.MAX_SAFE_INTEGER }),
        fc.integer({ min: 1, max: Number.MAX_SAFE_INTEGER }),
        (treasury, amountOboles, maxOboles) => {
          const decision = decide({ treasury, amountOboles, maxOboles });
          const due = BigInt(Math.min(amountOboles, maxOboles));
          expect(decision.applied).toBe(due <= treasury);
          if (decision.applied) {
            const spent = BigInt(decision.spentOboles);
            expect(spent).toBe(due);
            // Le trésor n'est jamais débiteur ; la conservation des oboles est éprouvée en base (pgTAP, intégration).
            expect(treasury - spent >= 0n).toBe(true);
            expect(decision.bounded).toBe(amountOboles > maxOboles);
          } else
            expect(decision).toEqual({
              applied: false,
              reason: 'uncovered',
              capOboles: Number(treasury),
            });
        },
      ),
    );
  });
});
