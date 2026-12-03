import { conflictContributeInputSchema } from '@oikos/contracts';
import { describe, expect, it } from 'vitest';
import {
  contributionInput,
  eligibleGalleys,
  parseConflictRules,
  quoteContribution,
  type ConflictRules,
} from './conflicts';
import type { ShipRow } from './fleet';
import type { ShipClassRule } from './ship-rules';

// Contribution à un conflit (#1297) : règles de la vue `conflict_rules`, galères proposées, valeur et entrée de commande.
const rules: ConflictRules = {
  tributeShareBps: 500,
  honorGain: 40,
  supplies: [
    { goodId: 'wheat', referencePriceOboles: 3 },
    { goodId: 'olive_oil', referencePriceOboles: 10 },
  ],
};
const classes = [
  { id: 'trireme', capacityUnits: 0, purchaseCostOboles: 600 },
  { id: 'merchantman', capacityUnits: 40, purchaseCostOboles: 900 },
] as ShipClassRule[];
const ship = (id: string, over: Partial<ShipRow> = {}): ShipRow => ({
  id,
  class_id: 'trireme',
  docked_city_id: 'c1',
  laid_up_at: null,
  ...over,
});
const ID = '3f2b8c1e-0d4a-4b7e-9a51-6c2d7e8f9a10';

describe('parseConflictRules', () => {
  it('lit la ligne unique : part du tribut, Timè et vivres à leur prix', () => {
    expect(
      parseConflictRules([{ tribute_share_bps: 500, honor_gain: 40, supplies: rules.supplies }]),
    ).toEqual({ open: true, rules });
  });

  it('aucune ligne : aucune contribution ouverte ; une ligne illisible ou double : échec', () => {
    expect(parseConflictRules([])).toEqual({ open: false });
    expect(parseConflictRules([{ tribute_share_bps: 500 }])).toBeNull();
    expect(parseConflictRules(null)).toBeNull();
    const row = { tribute_share_bps: 0, honor_gain: 0, supplies: [] };
    expect(parseConflictRules([row, row])).toBeNull();
    expect(
      parseConflictRules([{ ...row, supplies: [{ goodId: 'wheat', referencePriceOboles: 1.5 }] }]),
    ).toBeNull();
  });
});

describe('eligibleGalleys', () => {
  it('ne propose que les galères sans cargaison, à quai dans la cité de la maison et en service', () => {
    const ships = [
      ship('a'),
      ship('b', { class_id: 'merchantman' }),
      ship('c', { docked_city_id: null }),
      ship('d', { docked_city_id: 'c2' }),
      ship('e', { laid_up_at: '2026-12-01T00:00:00Z' }),
      ship('f', { class_id: 'unknown' }),
    ];
    expect(eligibleGalleys(ships, classes, 'c1')).toEqual([{ ship: ships[0], valueOboles: 600 }]);
  });

  it('ne propose pas une galère engagée dans un conflit en cours ; nulle ou absente, la galère est libre (#1327)', () => {
    const ships = [
      ship('a', { engaged_conflict_id: 'k1' }),
      ship('b', { engaged_conflict_id: null }),
      ship('c'),
    ];
    expect(eligibleGalleys(ships, classes, 'c1').map((galley) => galley.ship.id)).toEqual([
      'b',
      'c',
    ]);
  });
});

describe('quoteContribution', () => {
  const galleys = eligibleGalleys([ship('a'), ship('g')], classes, 'c1');

  it('somme les oboles, les vivres au prix de référence et les galères au prix d’achat', () => {
    expect(
      quoteContribution({ oboles: 100, supplies: { wheat: 10, olive_oil: 2 }, galleys }, rules),
    ).toEqual({ oboles: 100, suppliesOboles: 50, galleysOboles: 1200, valueOboles: 1350 });
  });

  it('une quantité nulle ne compte pas ; un vivre non accepté ou une valeur hors des entiers sûrs : rien', () => {
    expect(
      quoteContribution({ oboles: 5, supplies: { wheat: 0 }, galleys: [] }, rules)?.valueOboles,
    ).toBe(5);
    expect(quoteContribution({ oboles: 0, supplies: { iron: 1 }, galleys: [] }, rules)).toBeNull();
    expect(
      quoteContribution(
        { oboles: Number.MAX_SAFE_INTEGER, supplies: { wheat: 1 }, galleys: [] },
        rules,
      ),
    ).toBeNull();
  });
});

describe('contributionInput', () => {
  it('porte la valeur vue, les vivres dans l’ordre des identifiants et reste valable pour le contrat', () => {
    const galleys = eligibleGalleys([ship(ID)], classes, 'c1');
    const draft = { oboles: 0, supplies: { wheat: 4, olive_oil: 1, honey: 0 }, galleys };
    const value = quoteContribution(draft, rules)?.valueOboles ?? -1;
    const input = contributionInput(ID, draft, value);
    expect(input).toEqual({
      conflictId: ID,
      oboles: 0,
      supplies: [
        { goodId: 'olive_oil', quantity: 1 },
        { goodId: 'wheat', quantity: 4 },
      ],
      galleyShipIds: [ID],
      expectedValueOboles: 622,
    });
    expect(conflictContributeInputSchema.safeParse(input).success).toBe(true);
  });
});
