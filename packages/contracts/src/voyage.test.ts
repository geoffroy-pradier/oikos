import { describe, expect, it } from 'vitest';
import { domainEventSchema } from './events';
import {
  cargoLostAtSeaSchema,
  voyageArrivedSchema,
  voyageDepartedSchema,
  voyageDepartInputSchema,
  voyageDepartOutputSchema,
} from './voyage';

const SHIP = '01900000-0000-7000-8000-0000000003f1';
const [KALLISTE, ELAIA] = [
  '01900000-0000-7000-8000-000000000101',
  '01900000-0000-7000-8000-000000000103',
];

describe('voyage.depart', () => {
  const input = {
    shipId: SHIP,
    fromCityId: KALLISTE,
    toCityId: ELAIA,
    cargo: [{ goodId: 'wheat', quantity: 120 }],
    expectedCostOboles: 0,
  };
  const ok = (patch: Record<string, unknown>) =>
    voyageDepartInputSchema.safeParse({ ...input, ...patch }).success;

  it('navire, cités, cargaison et coût vu : tous obligatoires, aucun autre champ', () => {
    expect(ok({})).toBe(true);
    expect(ok({ cargo: [] })).toBe(true);
    for (const key of Object.keys(input))
      expect([key, ok({ [key]: undefined })]).toEqual([key, false]);
    expect(ok({ houseId: SHIP })).toBe(false);
    expect(ok({ toCityId: 'elaia' })).toBe(false);
  });

  it('escorte (#740) : facultative, chaque galère une fois, sans le navire escorté, au plus vingt', () => {
    const galley = (i: number) => `01900000-0000-7000-8000-0000000003${String(i).padStart(2, '0')}`;
    expect(ok({ escortShipIds: [] })).toBe(true);
    expect(ok({ escortShipIds: [galley(1), galley(2)] })).toBe(true);
    expect(ok({ escortShipIds: Array.from({ length: 20 }, (_, i) => galley(i)) })).toBe(true);
    expect(ok({ escortShipIds: Array.from({ length: 21 }, (_, i) => galley(i)) })).toBe(false);
    expect(ok({ escortShipIds: [galley(1), galley(1)] })).toBe(false);
    expect(ok({ escortShipIds: [galley(1), SHIP] })).toBe(false);
    expect(ok({ escortShipIds: ['galère'] })).toBe(false);
    expect(ok({ escortShipIds: galley(1) })).toBe(false);
  });

  it('identifiants rendus en minuscules (#1152) : une galère ne s’escorte pas elle-même sous une autre casse', () => {
    const galley = '01900000-0000-7000-8000-0000000003a1';
    const upper = (uuid: string) => uuid.toUpperCase();
    const parsed = voyageDepartInputSchema.parse({
      ...input,
      shipId: upper(SHIP),
      fromCityId: upper(KALLISTE),
      toCityId: upper(ELAIA),
      escortShipIds: [upper(galley)],
      bottomryLoan: { offerId: upper(galley), principal: 1, rateBps: 0, termDays: 1 },
    });
    expect([parsed.shipId, parsed.fromCityId, parsed.toCityId, parsed.escortShipIds]).toEqual([
      SHIP,
      KALLISTE,
      ELAIA,
      [galley],
    ]);
    expect(parsed.bottomryLoan?.offerId).toBe(galley);
    // Le même navire en tête et en escorte, ou deux fois en escorte, sous deux casses : refusé par le contrat.
    expect(ok({ shipId: upper(galley), escortShipIds: [galley] })).toBe(false);
    expect(ok({ shipId: galley, escortShipIds: [upper(galley)] })).toBe(false);
    expect(ok({ escortShipIds: [galley, upper(galley)] })).toBe(false);
    const refused = voyageDepartInputSchema.safeParse({
      ...input,
      shipId: upper(galley),
      escortShipIds: [galley],
    });
    expect(refused.error?.issues.map((issue) => [issue.path, issue.message])).toEqual([
      [['escortShipIds'], 'each ship of a convoy appears once'],
    ]);
  });

  it('coût vu entier positif ou nul (paramètres neutres : un départ ne coûte rien)', () => {
    expect(ok({ expectedCostOboles: 71 })).toBe(true);
    for (const expectedCostOboles of [-1, 2.5, '0', Number.NaN])
      expect([expectedCostOboles, ok({ expectedCostOboles })]).toEqual([expectedCostOboles, false]);
  });

  it('cargaison : quantités entières positives, chaque bien une fois, au plus cinquante lignes', () => {
    for (const quantity of [0, -3, 1.5, 1_000_001])
      expect([quantity, ok({ cargo: [{ goodId: 'wheat', quantity }] })]).toEqual([quantity, false]);
    expect(ok({ cargo: [{ goodId: 'Blé', quantity: 1 }] })).toBe(false);
    expect(
      ok({
        cargo: [
          { goodId: 'wheat', quantity: 1 },
          { goodId: 'wheat', quantity: 2 },
        ],
      }),
    ).toBe(false);
    expect(ok({ cargo: [{ goodId: 'wheat', quantity: 1, reserved: 1 }] })).toBe(false);
    const goods = (n: number) =>
      Array.from({ length: n }, (_, i) => ({ goodId: `good_${i}`, quantity: 1 }));
    expect(ok({ cargo: goods(50) })).toBe(true);
    expect(ok({ cargo: goods(51) })).toBe(false);
  });

  it('VoyageDeparted se relit tel qu’il est écrit ; ses parts du droit de port font le tout', () => {
    const departed = {
      type: 'VoyageDeparted' as const,
      payload: {
        voyageId: '01900000-0000-7000-8000-0000000004f1',
        shipId: SHIP,
        houseId: '01900000-0000-7000-8000-0000000000a1',
        fromCityId: KALLISTE,
        toCityId: ELAIA,
        departedAt: '2026-11-15T10:00:00.000Z',
        arrivesAt: '2026-11-15T14:00:00.000Z',
        cargo: [{ goodId: 'wheat', quantity: 120 }],
        provisionsOboles: 30,
        portDues: { oboles: 41, burned: 21, treasury: 20 },
      },
    };
    const written = JSON.parse(JSON.stringify(departed)) as unknown;
    expect(voyageDepartedSchema.parse(written)).toEqual(departed);
    expect(domainEventSchema.parse(written)).toEqual(departed);
    const payload = departed.payload;
    // Retardé par une tempête (#267) : le retard et l'événement qui le cause.
    const storm = { eventId: '01900000-0000-7000-8000-0000000004e1', delaySeconds: 3_600 };
    const stormy = { ...departed, payload: { ...payload, storm } };
    expect(domainEventSchema.parse(stormy)).toEqual(stormy);
    // Raccourci par un vent favorable (#266) : la grâce consommée et les secondes retirées.
    const fairWind = { graceUseId: storm.eventId, graceId: 'poseidon_wind', savedSeconds: 900 };
    const windy = { ...departed, payload: { ...payload, storm, fairWind } };
    expect(domainEventSchema.parse(windy)).toEqual(windy);
    // Allongé par une guerre de course (#741) : le retard et le conflit qui le cause.
    const privateering = { conflictId: storm.eventId, delaySeconds: 1_200 };
    const raided = { ...departed, payload: { ...payload, storm, privateering, fairWind } };
    expect(domainEventSchema.parse(raided)).toEqual(raided);
    // Risque de perte fixé au départ (#730) : absent des départs antérieurs, de 0 à 10 000 sinon.
    for (const lossRiskBps of [0, 1_500, 10_000]) {
      const risky = { ...departed, payload: { ...payload, lossRiskBps } };
      expect(domainEventSchema.parse(risky)).toEqual(risky);
    }
    // Escorté (#740) : le voyage de chaque galère, parti avec lui.
    const galley = { voyageId: '01900000-0000-7000-8000-0000000004f2', shipId: payload.voyageId };
    const escorted = { ...departed, payload: { ...payload, escorts: [galley] } };
    expect(domainEventSchema.parse(escorted)).toEqual(escorted);
    for (const changed of [
      { ...payload, lossRiskBps: -1 },
      { ...payload, lossRiskBps: 10_001 },
      { ...payload, lossRiskBps: 2.5 },
      { ...payload, fairWind: { ...fairWind, savedSeconds: 0 } },
      { ...payload, fairWind: { ...fairWind, graceUseId: 'vent' } },
      { ...payload, portDues: { oboles: 41, burned: 21, treasury: 21 } },
      { ...payload, toCityId: KALLISTE },
      { ...payload, provisionsOboles: -1 },
      { ...payload, storm: { ...storm, delaySeconds: 0 } },
      { ...payload, storm: { ...storm, eventId: 'tempête' } },
      { ...payload, privateering: { ...privateering, delaySeconds: 0 } },
      { ...payload, privateering: { eventId: storm.eventId, delaySeconds: 1 } },
      { ...payload, escorts: [{ ...galley, voyageId: 'convoi' }] },
      { ...payload, escorts: [{ ...galley, cargo: [] }] },
    ])
      expect(domainEventSchema.safeParse({ ...departed, payload: changed }).success).toBe(false);
  });
});

describe('VoyageArrived', () => {
  const arrived = {
    type: 'VoyageArrived' as const,
    payload: {
      voyageId: '01900000-0000-7000-8000-0000000004f1',
      shipId: SHIP,
      houseId: '01900000-0000-7000-8000-0000000000a1',
      fromCityId: KALLISTE,
      toCityId: ELAIA,
      arrivesAt: '2026-11-15T14:00:00.000Z',
      arrivedAt: '2026-11-15T14:10:00.000Z',
      cargo: [{ goodId: 'wheat', quantity: 120 }],
    },
  };

  it('se relit tel qu’il est écrit, cargaison vide comprise (navire sur lest)', () => {
    const written = JSON.parse(JSON.stringify(arrived)) as unknown;
    expect(voyageArrivedSchema.parse(written)).toEqual(arrived);
    expect(domainEventSchema.parse(written)).toEqual(arrived);
    const ballast = { ...arrived, payload: { ...arrived.payload, cargo: [] } };
    expect(domainEventSchema.parse(ballast)).toEqual(ballast);
  });

  it('daté de son échéance ou après, entre deux cités, avec des quantités entières positives', () => {
    const payload = arrived.payload;
    const parses = (changed: Record<string, unknown>) =>
      domainEventSchema.safeParse({ ...arrived, payload: { ...payload, ...changed } }).success;
    expect(parses({ arrivedAt: payload.arrivesAt })).toBe(true);
    for (const changed of [
      { arrivedAt: '2026-11-15T13:59:59.999Z' },
      { toCityId: KALLISTE },
      { cargo: [{ goodId: 'wheat', quantity: 0 }] },
      { arrivedAt: undefined },
      { worldId: KALLISTE },
    ])
      expect([changed, parses(changed)]).toEqual([changed, false]);
  });
});

describe('CargoLostAtSea (#730)', () => {
  const lost = {
    type: 'CargoLostAtSea' as const,
    payload: {
      voyageId: '01900000-0000-7000-8000-0000000004f1',
      shipId: SHIP,
      houseId: '01900000-0000-7000-8000-0000000000a1',
      fromCityId: KALLISTE,
      toCityId: ELAIA,
      arrivedAt: '2026-11-15T14:10:00.000Z',
      lossRiskBps: 1_500,
      cargo: [
        { goodId: 'olive_oil', quantity: 10 },
        { goodId: 'wheat', quantity: 120 },
      ],
    },
  };

  it('se relit tel qu’il est écrit', () => {
    const written = JSON.parse(JSON.stringify(lost)) as unknown;
    expect(cargoLostAtSeaSchema.parse(written)).toEqual(lost);
    expect(domainEventSchema.parse(written)).toEqual(lost);
  });

  it('une perte vient d’un risque non nul, entre deux cités, et emporte une cargaison non vide', () => {
    const parses = (changed: Record<string, unknown>) =>
      domainEventSchema.safeParse({ ...lost, payload: { ...lost.payload, ...changed } }).success;
    expect(parses({ lossRiskBps: 10_000 })).toBe(true);
    for (const changed of [
      { lossRiskBps: 0 },
      { lossRiskBps: 10_001 },
      { toCityId: KALLISTE },
      { cargo: [] },
      { cargo: [{ goodId: 'wheat', quantity: 0 }] },
      { cargo: [lost.payload.cargo[1], lost.payload.cargo[1]] },
      { houseName: 'Alcméonides' },
    ])
      expect([changed, parses(changed)]).toEqual([changed, false]);
  });
});

describe('réponse de voyage.depart : risque fixé (#730)', () => {
  const output = {
    voyageId: '01900000-0000-7000-8000-0000000004f1',
    shipId: SHIP,
    fromCityId: KALLISTE,
    toCityId: ELAIA,
    departedAt: '2026-11-15T10:00:00.000Z',
    arrivesAt: '2026-11-15T14:00:00.000Z',
    cargo: [{ goodId: 'wheat', quantity: 120 }],
    provisionsOboles: 30,
    portDuesOboles: 41,
    costOboles: 71,
  };

  it('présent de 0 à 10 000, ou absent (réponse rejouée d’un départ antérieur aux pertes)', () => {
    expect(voyageDepartOutputSchema.parse(output)).toEqual(output);
    for (const lossRiskBps of [0, 1_500, 10_000])
      expect(voyageDepartOutputSchema.parse({ ...output, lossRiskBps })).toEqual({
        ...output,
        lossRiskBps,
      });
  });

  it('refusé hors bornes ou non entier', () => {
    for (const lossRiskBps of [-1, 10_001, 2.5])
      expect([
        lossRiskBps,
        voyageDepartOutputSchema.safeParse({ ...output, lossRiskBps }).success,
      ]).toEqual([lossRiskBps, false]);
  });
});

describe('voyage.depart avec un prêt maritime (#731)', () => {
  it('porte l’offre et les conditions vues, sans garantie : c’est le voyage', () => {
    const bottomryLoan = {
      offerId: '01900000-0000-7000-8000-0000000731d1',
      principal: 1000,
      rateBps: 1200,
      termDays: 30,
    };
    const departure = {
      shipId: SHIP,
      fromCityId: KALLISTE,
      toCityId: ELAIA,
      cargo: [],
      expectedCostOboles: 0,
      bottomryLoan,
    };
    expect(voyageDepartInputSchema.parse(departure)).toEqual(departure);
    for (const patch of [
      { principal: 0 },
      { termDays: 367 },
      { rateBps: -1 },
      { offerId: undefined },
      { collateral: { kind: 'voyage' } },
    ])
      expect(
        voyageDepartInputSchema.safeParse({
          ...departure,
          bottomryLoan: { ...bottomryLoan, ...patch },
        }).success,
      ).toBe(false);
  });
});
