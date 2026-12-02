import { describe, expect, it } from 'vitest';
import { INITIAL_CONFIG, validateConfig, type Decrees } from './index';

const base = () =>
  structuredClone(INITIAL_CONFIG) as Record<string, unknown> & { decrees: Decrees };
const fieldsOf = (patch: Record<string, unknown>) => {
  const result = validateConfig({ ...base(), ...patch });
  return result.ok ? [] : result.errors.map((error) => error.split(':')[0]);
};

describe('trésor commun et tarifs des ligues (6.5, 5.6 ; #738)', () => {
  it('ouvertes depuis #765 : contribution bornée comme des grands travaux, moitié du droit de port, hégémon élu chaque année', () => {
    const result = validateConfig(base());
    if (!result.ok) throw new Error(result.errors.join('\n'));
    expect(result.config.decrees?.models.league_contribution).toEqual(
      result.config.decrees?.models.public_works,
    );
    // Un mandat d'hégémon dure comme celui d'un archonte, son vote aussi.
    expect(result.config.leagues).toEqual({
      portDuesDiscountBps: 5_000,
      hegemonTermDays: result.config.politics?.archon.termDays,
      hegemonVotingDays: result.config.politics?.archon.votingDays,
    });
  });

  it('remise entre membres en points de base, du droit nul au droit entier', () => {
    for (const portDuesDiscountBps of [0, 2500, 10_000])
      expect(fieldsOf({ leagues: { portDuesDiscountBps } })).toEqual([]);
    for (const portDuesDiscountBps of [-1, 10_001, 12.5])
      expect(fieldsOf({ leagues: { portDuesDiscountBps } })).toEqual([
        'leagues.portDuesDiscountBps',
      ]);
    expect(fieldsOf({ leagues: {} })).toEqual(['leagues.portDuesDiscountBps']);
    expect(fieldsOf({ leagues: { portDuesDiscountBps: 0, marketTaxDiscountBps: 0 } })).toEqual([
      'leagues',
    ]);
  });

  it('élection de l’hégémon : mandat et vote ensemble, le vote au plus le mandat (#739)', () => {
    const with_ = (patch: object) => fieldsOf({ leagues: { portDuesDiscountBps: 0, ...patch } });
    expect(with_({ hegemonTermDays: 28, hegemonVotingDays: 3 })).toEqual([]);
    expect(with_({ hegemonTermDays: 3, hegemonVotingDays: 3 })).toEqual([]);
    expect(with_({ hegemonTermDays: 1, hegemonVotingDays: 1 })).toEqual([]);
    expect(with_({ hegemonTermDays: 3, hegemonVotingDays: 4 })).toEqual([
      'leagues.hegemonVotingDays',
    ]);
    expect(with_({ hegemonTermDays: 28 })).toEqual(['leagues.hegemonVotingDays']);
    expect(with_({ hegemonVotingDays: 3 })).toEqual(['leagues.hegemonVotingDays']);
    expect(with_({ hegemonTermDays: 0, hegemonVotingDays: 1 })).toEqual([
      'leagues.hegemonTermDays',
      'leagues.hegemonVotingDays',
    ]);
    expect(with_({ hegemonTermDays: 367, hegemonVotingDays: 2.5 })).toEqual([
      'leagues.hegemonTermDays',
      'leagues.hegemonVotingDays',
    ]);
  });

  it('contribution : un montant borné, le minimum au plus le maximum', () => {
    const decrees = base().decrees;
    const with_ = (league_contribution: unknown) =>
      fieldsOf({ decrees: { ...decrees, models: { ...decrees.models, league_contribution } } });
    expect(with_({ minOboles: 100, maxOboles: 5000 })).toEqual([]);
    expect(with_({ minOboles: 100, maxOboles: 100 })).toEqual([]);
    expect(with_({ minOboles: 200, maxOboles: 100 })).toEqual([
      'decrees.models.league_contribution.maxOboles',
    ]);
    expect(with_({ minOboles: 0, maxOboles: 100 })).toEqual([
      'decrees.models.league_contribution.minOboles',
    ]);
    expect(with_({ maxOboles: 100 })).toEqual(['decrees.models.league_contribution.minOboles']);
  });
});
