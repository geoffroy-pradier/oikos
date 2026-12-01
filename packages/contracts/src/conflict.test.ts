import { describe, expect, it } from 'vitest';
import {
  boundedDecreeParamsSchemas,
  cityProposeDecreeInputSchema,
  decreeSpendingOboles,
} from './decree';
import { conflictContributeInputSchema } from './conflict';
import { domainEventSchema } from './events';

const CITY = '01900000-0000-7000-8000-000000000101';
const ALLY = '01900000-0000-7000-8000-000000000102';
const OTHER = '01900000-0000-7000-8000-000000000103';
const LEAGUE = '01900000-0000-7000-8000-0000000000e1';
const DECREE = '01900000-0000-7000-8000-0000000000d1';
const CONFLICT = '01900000-0000-7000-8000-0000000000c1';
const parse = (input: unknown) => cityProposeDecreeInputSchema.safeParse(input).success;
const event = (type: string, payload: object) =>
  domainEventSchema.safeParse({ type, payload }).success;
const OPEN = {
  kinds: ['embargo', 'privateering'] as const,
  days: 7,
  embargoSurchargeBps: 5000,
  privateeringDelayBps: 2500,
};

describe('décrets de conflit (6.5 ; #741)', () => {
  it('déclarer un genre à une cité ou à une ligue, pas aux deux ; faire la paix dans un conflit', () => {
    const declare = (params: object) => parse({ model: 'conflict_declare', params });
    expect(declare({ kind: 'embargo', targetCityId: OTHER })).toBe(true);
    expect(declare({ kind: 'blockade', targetLeagueId: LEAGUE })).toBe(true);
    expect(declare({ kind: 'war', targetCityId: OTHER })).toBe(false);
    expect(declare({ kind: 'embargo' })).toBe(false);
    expect(declare({ kind: 'embargo', targetCityId: OTHER, targetLeagueId: LEAGUE })).toBe(false);
    expect(declare({ kind: 'embargo', targetCityId: OTHER, days: 3 })).toBe(false);
    // Identifiants rendus en minuscules : la base compare les paramètres en texte.
    const upper = { model: 'conflict_peace', params: { conflictId: CONFLICT.toUpperCase() } };
    expect(cityProposeDecreeInputSchema.parse(upper).params).toEqual({ conflictId: CONFLICT });
    expect(parse({ model: 'conflict_peace', params: {} })).toBe(false);
    expect(
      decreeSpendingOboles({
        model: 'conflict_declare',
        params: { kind: 'embargo', targetCityId: OTHER },
      }),
    ).toBe(0);
  });

  it('fermés tant que la configuration ne les ouvre pas ; un genre fermé ne se déclare pas', () => {
    const closed = boundedDecreeParamsSchemas({});
    expect(closed.conflict_declare).toBeUndefined();
    expect(closed.conflict_peace).toBeUndefined();
    const open = boundedDecreeParamsSchemas({ conflict_declare: OPEN });
    expect(open.conflict_peace).toBeUndefined();
    const schema = open.conflict_declare;
    expect(schema?.parse({ kind: 'embargo', targetLeagueId: LEAGUE.toUpperCase() })).toEqual({
      kind: 'embargo',
      targetLeagueId: LEAGUE,
    });
    expect(schema?.safeParse({ kind: 'blockade', targetCityId: OTHER }).success).toBe(false);
    expect(
      boundedDecreeParamsSchemas({ conflict_peace: {} }).conflict_peace?.parse({
        conflictId: CONFLICT,
      }),
    ).toEqual({ conflictId: CONFLICT });
  });

  it('caducité : chaque modèle de conflit a ses raisons, que nul autre décret ne prend', () => {
    const lapsed = (decree: unknown, reason: string) =>
      event('DecreeLapsed', { decreeId: DECREE, cityId: CITY, decree, reason });
    const declare = { model: 'conflict_declare', params: { kind: 'embargo', targetCityId: OTHER } };
    const peace = { model: 'conflict_peace', params: { conflictId: CONFLICT } };
    for (const reason of [
      'model_closed',
      'kind_closed',
      'target_inactive',
      'same_camp',
      'in_conflict',
    ])
      expect([reason, lapsed(declare, reason)]).toEqual([reason, true]);
    for (const reason of ['conflict_inactive', 'not_in_conflict', 'league_full'])
      expect([reason, lapsed(declare, reason)]).toEqual([reason, false]);
    for (const reason of ['model_closed', 'conflict_inactive', 'not_in_conflict'])
      expect([reason, lapsed(peace, reason)]).toEqual([reason, true]);
    expect(lapsed(peace, 'in_conflict')).toBe(false);
    expect(lapsed({ model: 'league_leave', params: {} }, 'in_conflict')).toBe(false);
    expect(
      event('DecreeLapsed', {
        decreeId: DECREE,
        cityId: CITY,
        decree: declare,
        reason: 'uncovered',
        capOboles: 0,
      }),
    ).toBe(false);
  });

  it('événements : deux camps disjoints, menés par la cité qui déclare et par la cible', () => {
    const camps = {
      conflictId: CONFLICT,
      kind: 'embargo',
      cityId: CITY,
      declaringLeague: { leagueId: LEAGUE, name: 'Ligue de Délos' },
      targetCityId: OTHER,
      targetLeague: null,
      declarers: [CITY, ALLY],
      targets: [OTHER],
    };
    const declared = (extra: object) =>
      event('ConflictDeclared', {
        ...camps,
        decreeId: DECREE,
        effectBps: 5000,
        startDay: 10,
        endDay: 17,
        ...extra,
      });
    expect(declared({})).toBe(true);
    expect(declared({ targetCityId: null, targetLeague: null })).toBe(false);
    expect(declared({ declarers: [ALLY] })).toBe(false);
    expect(declared({ targets: [OTHER, ALLY] })).toBe(false);
    expect(declared({ targets: [ALLY] })).toBe(false);
    expect(declared({ endDay: 10 })).toBe(false);
    expect(declared({ effectBps: 10_001 })).toBe(false);
    expect(declared({ kind: 'blockade', effectBps: 0 })).toBe(true);
    expect(declared({ kind: 'blockade', effectBps: 1 })).toBe(false);
    // Une ligue visée : aucune cité visée, la ligue nommée.
    expect(
      declared({
        declaringLeague: null,
        declarers: [CITY],
        targetCityId: null,
        targetLeague: { leagueId: LEAGUE, name: 'Ligue de Délos' },
        targets: [ALLY, OTHER],
      }),
    ).toBe(true);
    const ended = (extra: object) =>
      event('ConflictEnded', {
        ...camps,
        outcome: 'peace',
        decreeId: DECREE,
        endedDay: 12,
        ...extra,
      });
    expect(ended({})).toBe(true);
    expect(ended({ outcome: 'expired', decreeId: null })).toBe(true);
    expect(ended({ outcome: 'expired' })).toBe(false);
    expect(ended({ decreeId: null })).toBe(false);
    expect(ended({ outcome: 'victory' })).toBe(false);
  });
});

describe('contributions et résolution des conflits (6.5 ; #742)', () => {
  const GALLEY = '01900000-0000-7000-8000-0000000000f1';
  const contribute = (input: object) =>
    conflictContributeInputSchema.safeParse({
      conflictId: CONFLICT,
      oboles: 0,
      supplies: [],
      galleyShipIds: [],
      expectedValueOboles: 10,
      ...input,
    }).success;

  it('une contribution donne des oboles, des vivres ou des galères, chacun une fois', () => {
    expect(contribute({ oboles: 10 })).toBe(true);
    expect(contribute({ supplies: [{ goodId: 'wheat', quantity: 2 }] })).toBe(true);
    expect(contribute({ galleyShipIds: [GALLEY] })).toBe(true);
    expect(contribute({})).toBe(false);
    expect(contribute({ oboles: -1 })).toBe(false);
    expect(contribute({ oboles: 1.5 })).toBe(false);
    const wheat = { goodId: 'wheat', quantity: 2 };
    expect(contribute({ supplies: [wheat, { ...wheat, quantity: 3 }] })).toBe(false);
    expect(contribute({ supplies: [{ goodId: 'wheat', quantity: 0 }] })).toBe(false);
    expect(contribute({ galleyShipIds: [GALLEY, GALLEY.toUpperCase()] })).toBe(false);
    expect(contribute({ oboles: 1, mercenaries: 3 })).toBe(false);
  });

  it('événements : une contribution vaut quelque chose ; un tribut ne crée pas de monnaie', () => {
    const contributed = {
      contributionId: DECREE,
      conflictId: CONFLICT,
      houseId: OTHER,
      cityId: CITY,
      side: 'declarer',
      oboles: 5,
      supplies: [],
      galleyShipIds: [],
      valueOboles: 5,
    };
    expect(event('ConflictContributed', contributed)).toBe(true);
    expect(event('ConflictContributed', { ...contributed, valueOboles: 0 })).toBe(false);
    const resolved = (extra: object) =>
      event('ConflictResolved', {
        conflictId: CONFLICT,
        outcome: 'expired',
        resolvedDay: 12,
        declarerScore: 30,
        targetScore: 20,
        winner: 'declarer',
        tributeOboles: 9,
        paid: [{ cityId: OTHER, oboles: 9 }],
        received: [
          { cityId: CITY, oboles: 5 },
          { cityId: ALLY, oboles: 4 },
        ],
        ...extra,
      });
    expect(resolved({})).toBe(true);
    expect(resolved({ received: [{ cityId: CITY, oboles: 10 }] })).toBe(false);
    expect(resolved({ paid: [{ cityId: OTHER, oboles: 8 }] })).toBe(false);
    const none = { tributeOboles: 0, paid: [], received: [] };
    expect(resolved({ winner: null, ...none })).toBe(true);
    expect(resolved({ winner: null })).toBe(false);
    expect(resolved({ outcome: 'peace', winner: null, ...none })).toBe(true);
  });
});
