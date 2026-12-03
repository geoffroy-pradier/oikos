import { INITIAL_CONFIG, type GameConfig } from '@oikos/config';
import { describe, expect, it } from 'vitest';
import {
  destinationsFrom,
  escortCandidates,
  parseShipRules,
  quoteConvoy,
  quoteDeparture,
  withCityCoefficients,
} from './ship-rules';

const SHIPS = (INITIAL_CONFIG as GameConfig).ships;
const initial = () => {
  const rules = parseShipRules({ ships: SHIPS });
  if (!rules) throw new Error('initial ship rules must parse');
  return rules;
};

describe('règles du transport lues par le client', () => {
  it('la configuration initiale se lit ; une version sans transport ne propose rien', () => {
    expect(initial().classes.map((row) => row.id)).toEqual(['coaster', 'round_ship', 'galley']);
    for (const row of [null, {}, { ships: null }])
      expect(parseShipRules(row)).toMatchObject({ classes: [], routes: [] });
  });

  it('une version sans routes ni droit de port reste lisible : aucun départ', () => {
    const rules = parseShipRules({ ships: { classes: SHIPS.classes } });
    expect(rules?.routes).toEqual([]);
    expect(rules && quoteDeparture(rules, 'coaster', 'kalliste', 'elaia')).toBeNull();
  });

  it('risques de perte (#730) : nuls pour une version publiée avant eux, lus sinon, refusés hors bornes', () => {
    const [route] = SHIPS.routes.map(({ cities, hours, provisionsOboles }) => ({
      cities,
      hours,
      provisionsOboles,
    }));
    const read = (patch: Record<string, unknown>) =>
      parseShipRules({ ships: { ...SHIPS, routes: [{ ...route, ...patch }] } })?.routes[0];
    expect(read({})).toMatchObject({ lossRiskBps: 0, stormLossRiskBps: 0 });
    expect(read({ lossRiskBps: 250, stormLossRiskBps: 1_000 })).toMatchObject({
      lossRiskBps: 250,
      stormLossRiskBps: 1_000,
    });
    for (const bad of [-1, 10_001, 2.5]) expect(read({ lossRiskBps: bad })).toBeUndefined();
  });

  it('galère d’escorte (#740) : capacité nulle et réduction du risque lues, nulle pour une version antérieure', () => {
    const [coaster] = SHIPS.classes;
    const read = (patch: Record<string, unknown>) =>
      parseShipRules({ ships: { ...SHIPS, classes: [{ ...coaster, ...patch }] } })?.classes[0];
    expect(read({})).toMatchObject({ lossRiskReductionBps: 0 });
    expect(read({ capacityUnits: 0, lossRiskReductionBps: 5_000 })).toMatchObject({
      capacityUnits: 0,
      lossRiskReductionBps: 5_000,
    });
    for (const bad of [-1, 10_001, 2.5])
      expect(read({ lossRiskReductionBps: bad })).toBeUndefined();
    expect(read({ capacityUnits: -1 })).toBeUndefined();
  });

  it('une valeur fausse fait échouer la lecture, jamais un prix inventé', () => {
    const [coaster] = SHIPS.classes;
    for (const purchaseCostOboles of [0, -1, 2.5, '2400'])
      expect(
        parseShipRules({ ships: { classes: [{ ...coaster, purchaseCostOboles }], routes: [] } }),
      ).toBeNull();
  });

  it('destinations : les routes de la cité, dans un sens ou l’autre, des plus courtes aux plus longues', () => {
    expect(destinationsFrom(initial(), 'kalliste')).toEqual([
      { slug: 'dikaia', hours: 3 },
      { slug: 'emporion', hours: 3 },
      { slug: 'ampelos', hours: 4 },
      { slug: 'elaia', hours: 4 },
      { slug: 'myrrhine', hours: 4 },
      { slug: 'halos', hours: 6 },
    ]);
    expect(destinationsFrom(initial(), 'halos').map(({ slug }) => slug)).toEqual([
      'chalkeia',
      'emporion',
      'gamelia',
      'ampelos',
      'kalliste',
      'elaia',
    ]);
    // Une cité de #706 n'a que ses voisines (#707) : un trajet lointain passe par une escale.
    expect(destinationsFrom(initial(), 'gamelia')).toEqual([
      { slug: 'halos', hours: 3 },
      { slug: 'emporion', hours: 4 },
      { slug: 'elaia', hours: 5 },
    ]);
    expect(destinationsFrom(initial(), 'atlantis')).toEqual([]);
  });

  it('coût d’un départ calculé comme l’API : provisions plus droit de port, arrondis vers le haut', () => {
    const rules = initial();
    // Configuration initiale (#668) : les provisions de la route et le droit de port d'Elaia ; un navire rond est
    // plus lent.
    expect(quoteDeparture(rules, 'coaster', 'kalliste', 'elaia')).toEqual({
      provisionsOboles: 4,
      portDuesOboles: 18,
      totalOboles: 22,
      durationSeconds: 4 * 3600,
      // Pertes en mer (#730, #764) : 0,03 % par heure de route, un point de plus pendant une tempête.
      lossRiskBps: 12,
      stormLossRiskBps: 100,
    });
    expect(quoteDeparture(rules, 'round_ship', 'elaia', 'kalliste')?.durationSeconds).toBe(19_200);
    const priced = {
      ...rules,
      routes: rules.routes.map((route) => ({ ...route, provisionsOboles: { coaster: 7 } })),
      portDues: {
        byClassOboles: { coaster: 10 },
        burnShareBps: 5000,
        cityCoefficientBps: { elaia: 12_500 },
      },
    };
    // Droit : ⌈10 × 1,25⌉ = 13 ; total 20.
    expect(quoteDeparture(priced, 'coaster', 'kalliste', 'elaia')).toMatchObject({
      provisionsOboles: 7,
      portDuesOboles: 13,
      totalOboles: 20,
    });
    expect(quoteDeparture(priced, 'trireme', 'kalliste', 'elaia')).toBeNull();
    expect(quoteDeparture(priced, 'coaster', 'kalliste', 'kalliste')).toBeNull();
  });

  it('convoi (#740, #1152) : coûts de chaque navire additionnés, durée du plus lent, meilleure réduction, la sienne comprise', () => {
    const rules = initial();
    // Configuration initiale : un caboteur seul, comme `quoteDeparture`, sans réduction.
    expect(quoteConvoy(rules, ['coaster'], 'kalliste', 'elaia')).toEqual({
      ...quoteDeparture(rules, 'coaster', 'kalliste', 'elaia'),
      lossRiskReductionBps: 0,
    });
    // Escorté par une galère (provisions 7, droit de port nul, vitesse 12 000) : le caboteur reste le plus lent.
    expect(quoteConvoy(rules, ['coaster', 'galley'], 'kalliste', 'elaia')).toEqual({
      provisionsOboles: 11,
      portDuesOboles: 18,
      totalOboles: 29,
      durationSeconds: 4 * 3600,
      lossRiskBps: 12,
      stormLossRiskBps: 100,
      lossRiskReductionBps: 6_000,
    });
    // Un navire rond, plus lent que sa galère, donne sa durée au convoi.
    expect(quoteConvoy(rules, ['round_ship', 'galley'], 'elaia', 'kalliste')?.durationSeconds).toBe(
      19_200,
    );
    // Une classe qui porte sa propre réduction la compte, même sans escorte ; seule la meilleure compte.
    const guarded = {
      ...rules,
      classes: [
        ...rules.classes.map((row) =>
          row.id === 'coaster' ? { ...row, lossRiskReductionBps: 2_500 } : row,
        ),
        {
          id: 'trireme',
          capacityUnits: 0,
          speedBps: 12_000,
          purchaseCostOboles: 1,
          dailyUpkeepOboles: 0,
          lossRiskReductionBps: 8_000,
        },
      ],
    };
    expect(quoteConvoy(guarded, ['coaster'], 'kalliste', 'elaia')?.lossRiskReductionBps).toBe(
      2_500,
    );
    expect(
      quoteConvoy(guarded, ['coaster', 'trireme', 'galley'], 'kalliste', 'elaia')
        ?.lossRiskReductionBps,
    ).toBe(8_000);
    // Une classe inconnue, ou aucune route : pas de devis.
    expect(quoteConvoy(rules, ['coaster', 'trireme'], 'kalliste', 'elaia')).toBeNull();
    expect(quoteConvoy(rules, ['coaster', 'galley'], 'kalliste', 'kalliste')).toBeNull();
  });

  it('galères d’escorte proposées (#1152) : à quai et armées dans la même cité, sans cargaison, jamais le navire lui-même', () => {
    const rules = initial();
    const ship = (
      id: string,
      class_id: string,
      docked_city_id: string | null,
      laid_up_at = null,
    ) => ({
      id,
      class_id,
      docked_city_id,
      laid_up_at: laid_up_at as string | null,
    });
    const [lead, galley] = [ship('lead', 'coaster', 'k'), ship('g1', 'galley', 'k')];
    const ships = [
      lead,
      galley,
      ship('g2', 'galley', 'e'),
      ship('g3', 'galley', null),
      { ...ship('g4', 'galley', 'k'), laid_up_at: '2026-12-01T00:00:00Z' },
      ship('c2', 'coaster', 'k'),
      ship('old', 'trireme', 'k'),
      ship('g5', 'galley', 'k'),
    ];
    expect(escortCandidates(rules, lead, ships).map((row) => row.id)).toEqual(['g1', 'g5']);
    // Une galère n'escorte pas : elle n'a rien à protéger ; un navire en mer ne part pas.
    expect(escortCandidates(rules, galley, ships)).toEqual([]);
    expect(escortCandidates(rules, ship('sea', 'coaster', null), ships)).toEqual([]);
  });

  it('droit de port en vigueur : le coefficient de chaque cité du monde, lu dans `city_rates` (#262)', () => {
    const priced = {
      ...initial(),
      portDues: { byClassOboles: { coaster: 10 }, burnShareBps: 5000, cityCoefficientBps: {} },
    };
    const slugs = new Map([
      ['e1', 'elaia'],
      ['k1', 'kalliste'],
    ]);
    // Elaia a décrété ×1,5 ; la cité homonyme d'un autre monde (e2) ne compte pas.
    const inForce = withCityCoefficients(
      priced,
      [
        { city_id: 'e1', port_dues_coefficient_bps: 15_000 },
        { city_id: 'e2', port_dues_coefficient_bps: 50_000 },
      ],
      slugs,
    );
    expect(inForce?.portDues.cityCoefficientBps).toEqual({ elaia: 15_000 });
    expect(inForce && quoteDeparture(inForce, 'coaster', 'kalliste', 'elaia')?.portDuesOboles).toBe(
      15,
    );
    // Sans ligne, la configuration ; une ligne illisible : inconnu, jamais le coefficient ×1 supposé.
    expect(withCityCoefficients(priced, [], slugs)).toEqual(priced);
    for (const bad of [
      null,
      [{ city_id: 'e1' }],
      [{ city_id: 'e1', port_dues_coefficient_bps: 1.5 }],
    ])
      expect(withCityCoefficients(priced, bad, slugs)).toBeNull();
  });

  it('tarif préférentiel (#738) : remise dans les ports de la ligue de la cité de la maison, comme l’API', () => {
    const priced = {
      ...initial(),
      portDues: { byClassOboles: { coaster: 41 }, burnShareBps: 5000, cityCoefficientBps: {} },
    };
    const slugs = new Map([
      ['e1', 'elaia'],
      ['k1', 'kalliste'],
      ['h1', 'halos'],
    ]);
    const rows = (elaiaLeague: string | null) => [
      {
        city_id: 'k1',
        port_dues_coefficient_bps: 10_000,
        league_id: 'L',
        port_dues_discount_bps: 2_500,
      },
      {
        city_id: 'e1',
        port_dues_coefficient_bps: 12_500,
        league_id: elaiaLeague,
        port_dues_discount_bps: 2_500,
      },
      {
        city_id: 'h1',
        port_dues_coefficient_bps: 10_000,
        league_id: null,
        port_dues_discount_bps: 0,
      },
    ];
    const quote = (rules: ReturnType<typeof withCityCoefficients>, to: string) =>
      rules && quoteDeparture(rules, 'coaster', 'kalliste', to)?.portDuesOboles;
    // Kallistè et Elaia dans L : ⌈⌈41 × 1,25⌉ × 0,75⌉ = 39 à Elaia ; Halos, hors de toute ligue, 41.
    const member = withCityCoefficients(priced, rows('L'), slugs, 'k1');
    // Pas de remise dans le port de Kallistè, la cité de la maison.
    expect(member?.portDues.memberDiscountBps).toEqual({ elaia: 2_500 });
    expect([quote(member, 'elaia'), quote(member, 'halos')]).toEqual([39, 41]);
    // Elaia dans une autre ligue, maison d'une cité hors de toute ligue, ou cité inconnue : aucune remise.
    expect(quote(withCityCoefficients(priced, rows('M'), slugs, 'k1'), 'elaia')).toBe(52);
    expect(quote(withCityCoefficients(priced, rows('L'), slugs, 'h1'), 'elaia')).toBe(52);
    expect(quote(withCityCoefficients(priced, rows('L'), slugs), 'elaia')).toBe(52);
    expect(
      withCityCoefficients(
        priced,
        [{ ...rows('L')[0], port_dues_discount_bps: 10_001 }],
        slugs,
        'k1',
      ),
    ).toBeNull();
  });

  it('un embargo du port d’arrivée contre la cité de la maison majore son droit de port, comme l’API (#742)', () => {
    const priced = {
      ...initial(),
      portDues: { byClassOboles: { coaster: 41 }, burnShareBps: 5000, cityCoefficientBps: {} },
    };
    const slugs = new Map([
      ['e1', 'elaia'],
      ['k1', 'kalliste'],
    ]);
    const rows = [
      { city_id: 'k1', port_dues_coefficient_bps: 10_000, port_dues_embargo_bps: 0 },
      { city_id: 'e1', port_dues_coefficient_bps: 12_500, port_dues_embargo_bps: 5_000 },
    ];
    // ⌈41 × ⌈1,25 × 1,5⌉⌉ = ⌈41 × 1,875⌉ = 77 à Elaia ; une vue d'avant la colonne, ou nulle : 52.
    const quote = (read: unknown[]) =>
      quoteDeparture(
        withCityCoefficients(priced, read, slugs, 'k1') ?? priced,
        'coaster',
        'kalliste',
        'elaia',
      )?.portDuesOboles;
    expect(quote(rows)).toBe(77);
    expect(quote(rows.map(({ port_dues_embargo_bps: _, ...row }) => row))).toBe(52);
    expect(quote(rows.map((row) => ({ ...row, port_dues_embargo_bps: null })))).toBe(52);
    expect(
      withCityCoefficients(priced, [{ ...rows[1], port_dues_embargo_bps: 10_001 }], slugs, 'k1'),
    ).toBeNull();
  });
});
