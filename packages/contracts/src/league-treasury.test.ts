import { describe, expect, it } from 'vitest';
import {
  boundedDecreeParamsSchemas,
  cityProposeDecreeInputSchema,
  decreeSpendingOboles,
} from './decree';
import { domainEventSchema } from './events';

const CITY = '01900000-0000-7000-8000-000000000101';
const OTHER = '01900000-0000-7000-8000-000000000103';
const LEAGUE = '01900000-0000-7000-8000-0000000000e1';
const DECREE = '01900000-0000-7000-8000-0000000000d1';
const event = (type: string, payload: object) =>
  domainEventSchema.safeParse({ type, payload }).success;
const contribution = (params: object) =>
  cityProposeDecreeInputSchema.safeParse({ model: 'league_contribution', params });

describe('trésor commun des ligues (6.5 ; #738)', () => {
  it('une contribution vise une ligue et prend un montant au trésor de la cité', () => {
    expect(contribution({ leagueId: LEAGUE, amountOboles: 600 }).success).toBe(true);
    expect(
      contribution({ leagueId: LEAGUE.toUpperCase(), amountOboles: 600 }).data?.params,
    ).toEqual({ leagueId: LEAGUE, amountOboles: 600 });
    for (const params of [
      { amountOboles: 600 },
      { leagueId: LEAGUE },
      { leagueId: LEAGUE, amountOboles: 0 },
      { leagueId: LEAGUE, amountOboles: 1.5 },
      { leagueId: 'délos', amountOboles: 600 },
    ])
      expect(contribution(params).success).toBe(false);
    expect(
      decreeSpendingOboles({
        model: 'league_contribution',
        params: { leagueId: LEAGUE, amountOboles: 600 },
      }),
    ).toBe(600);
  });

  it('fermée tant que la configuration ne la borne pas ; montant entre ses bornes', () => {
    expect(boundedDecreeParamsSchemas({}).league_contribution).toBeUndefined();
    const bounded = boundedDecreeParamsSchemas({
      league_contribution: { minOboles: 100, maxOboles: 1000 },
    }).league_contribution;
    expect(bounded?.safeParse({ leagueId: LEAGUE, amountOboles: 100 }).success).toBe(true);
    expect(bounded?.safeParse({ leagueId: LEAGUE, amountOboles: 1000 }).success).toBe(true);
    expect(bounded?.safeParse({ leagueId: LEAGUE, amountOboles: 99 }).success).toBe(false);
    expect(bounded?.safeParse({ leagueId: LEAGUE, amountOboles: 1001 }).success).toBe(false);
  });

  it('application et caducité : comme une dépense, ou hors de la ligue visée', () => {
    const decree = {
      model: 'league_contribution',
      params: { leagueId: LEAGUE, amountOboles: 600 },
    };
    const base = { decreeId: DECREE, cityId: CITY, decree };
    expect(event('DecreeApplied', { ...base, spentOboles: 600 })).toBe(true);
    expect(event('DecreeApplied', base)).toBe(false);
    expect(event('DecreeLapsed', { ...base, reason: 'uncovered', capOboles: 10 })).toBe(true);
    expect(event('DecreeLapsed', { ...base, reason: 'not_in_league' })).toBe(true);
    expect(event('DecreeLapsed', { ...base, reason: 'model_closed' })).toBe(true);
    for (const reason of [
      'in_league',
      'name_taken',
      'league_full',
      'league_inactive',
      'not_hegemon',
    ])
      expect([reason, event('DecreeLapsed', { ...base, reason })]).toEqual([reason, false]);
    const leave = { model: 'league_leave', params: {} };
    expect(
      event('DecreeLapsed', { ...base, decree: leave, reason: 'uncovered', capOboles: 0 }),
    ).toBe(false);
  });

  it('dissolution : les parts font tout le trésor versé, chaque cité une fois', () => {
    const base = { leagueId: LEAGUE, name: 'Ligue de Délos', totalOboles: 1001 };
    const shared = (shares: object[]) => event('LeagueTreasuryShared', { ...base, shares });
    expect(shared([{ cityId: CITY, oboles: 1001 }])).toBe(true);
    expect(
      shared([
        { cityId: CITY, oboles: 501 },
        { cityId: OTHER, oboles: 500 },
      ]),
    ).toBe(true);
    expect(shared([{ cityId: CITY, oboles: 1000 }])).toBe(false);
    expect(
      shared([
        { cityId: CITY, oboles: 501 },
        { cityId: CITY, oboles: 500 },
      ]),
    ).toBe(false);
    expect(shared([])).toBe(false);
    expect(
      shared([
        { cityId: CITY, oboles: 1001 },
        { cityId: OTHER, oboles: 0 },
      ]),
    ).toBe(false); // Cinq parts au plus : les dernières cités d'une ligue de cinq.
    const cities = (n: number) =>
      Array.from({ length: n }, (_, rank) => ({
        cityId: `01900000-0000-7000-8000-00000000010${rank}`,
        oboles: rank === 0 ? 1001 - (n - 1) * 100 : 100,
      }));
    expect(shared(cities(5))).toBe(true);
    expect(shared(cities(6))).toBe(false);
  });
});
