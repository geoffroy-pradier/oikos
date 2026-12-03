import { describe, expect, it } from 'vitest';
import {
  boundedDecreeParamsSchemas,
  cityProposeDecreeInputSchema,
  decreeSpendingOboles,
} from './decree';
import { domainEventSchema } from './events';

const CITY = '01900000-0000-7000-8000-000000000101';
const LEAGUE = '01900000-0000-7000-8000-0000000000e1';
const CONFLICT = '01900000-0000-7000-8000-0000000000c1';
const DECREE = '01900000-0000-7000-8000-0000000000d1';
const event = (type: string, payload: object) =>
  domainEventSchema.safeParse({ type, payload }).success;
const engage = (params: object) =>
  cityProposeDecreeInputSchema.safeParse({ model: 'league_conflict_contribution', params });

describe('contribution du trésor de ligue à un conflit (6.5 ; #1230)', () => {
  it('vise une ligue et un conflit, en minuscules, et engage un montant entier', () => {
    const params = { leagueId: LEAGUE, conflictId: CONFLICT, amountOboles: 600 };
    expect(
      engage({ ...params, leagueId: LEAGUE.toUpperCase(), conflictId: CONFLICT.toUpperCase() }).data
        ?.params,
    ).toEqual(params);
    for (const wrong of [
      { leagueId: LEAGUE, amountOboles: 600 },
      { conflictId: CONFLICT, amountOboles: 600 },
      { ...params, amountOboles: 0 },
      { ...params, amountOboles: 1.5 },
      { ...params, houseId: CITY },
    ])
      expect(engage(wrong).success).toBe(false);
    // Rien n'est pris au trésor de la cité : pas de plafond de dépense à la proposition.
    expect(decreeSpendingOboles({ model: 'league_conflict_contribution', params })).toBe(0);
  });

  it('fermée tant que la configuration ne la borne pas ; montant entre ses bornes', () => {
    expect(boundedDecreeParamsSchemas({}).league_conflict_contribution).toBeUndefined();
    const bounded = boundedDecreeParamsSchemas({
      league_conflict_contribution: { minOboles: 100, maxOboles: 1000 },
    }).league_conflict_contribution;
    const at = (amountOboles: number) =>
      bounded?.safeParse({ leagueId: LEAGUE, conflictId: CONFLICT, amountOboles }).success;
    expect([at(99), at(100), at(1000), at(1001)]).toEqual([false, true, true, false]);
  });

  it('appliquée avec son montant ; caduque pour ses seules raisons', () => {
    const decree = {
      model: 'league_conflict_contribution',
      params: { leagueId: LEAGUE, conflictId: CONFLICT, amountOboles: 600 },
    };
    const base = { decreeId: DECREE, cityId: CITY, decree };
    expect(event('DecreeApplied', { ...base, spentOboles: 600 })).toBe(true);
    expect(event('DecreeApplied', base)).toBe(false);
    expect(event('DecreeLapsed', { ...base, reason: 'uncovered', capOboles: 0 })).toBe(true);
    expect(event('DecreeLapsed', { ...base, reason: 'uncovered' })).toBe(false);
    for (const reason of [
      'model_closed',
      'league_inactive',
      'not_hegemon',
      'conflict_inactive',
      'not_in_conflict',
    ])
      expect([reason, event('DecreeLapsed', { ...base, reason })]).toEqual([reason, true]);
    for (const reason of ['in_league', 'not_in_league', 'league_full', 'same_camp', 'kind_closed'])
      expect([reason, event('DecreeLapsed', { ...base, reason })]).toEqual([reason, false]);
    // Les autres modèles gardent leurs raisons : une paix ne devient pas caduque faute de trésor.
    const peace = { model: 'conflict_peace', params: { conflictId: CONFLICT } };
    expect(
      event('DecreeLapsed', { ...base, decree: peace, reason: 'uncovered', capOboles: 0 }),
    ).toBe(false);
    const works = { model: 'public_works', params: { amountOboles: 600 } };
    expect(event('DecreeLapsed', { ...base, decree: works, reason: 'not_in_conflict' })).toBe(
      false,
    );
  });
});
