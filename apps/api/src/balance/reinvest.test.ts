import { describe, expect, it } from 'vitest';
import { EVADE_EVERY } from './liturgy';
import {
  chooseAsset,
  FLEET_MAX,
  fleetUpkeepDue,
  newReinvest,
  ESTATES_MAX,
  propertiesOnOffer,
  reinvests,
  REINVEST_EVERY,
  shipsOnOffer,
} from './reinvest';
import { config } from './city';

describe('réinvestissement du surplus au banc (#1150)', () => {
  it('une maison des cités sur quatre réinvestit, jamais une maison qui se dérobe ni un armateur', () => {
    const ranks = Array.from({ length: 4 * REINVEST_EVERY }, (_, rank) => rank);
    expect(ranks.filter((rank) => reinvests(rank, 12))).toEqual([2, 6, 10]);
    expect(ranks.filter((rank) => reinvests(rank, 12) && rank % EVADE_EVERY === 0)).toEqual([]);
  });

  const vacant = [
    { propertyId: 'p-town-2', sizeId: 'townhouse', lot: 2, priceOboles: 600 },
    { propertyId: 'p-town-1', sizeId: 'townhouse', lot: 1, priceOboles: 600 },
    { propertyId: 'p-tenement', sizeId: 'tenement', lot: 1, priceOboles: 1_800 },
  ];
  const ships = [
    { id: 'round_ship', purchaseCostOboles: 6_000 },
    { id: 'coaster', purchaseCostOboles: 2_400 },
  ];

  it('le bien le plus cher qu’elle peut payer, ou le navire le plus cher, selon le genre qu’elle préfère', () => {
    expect(chooseAsset({ spendable: 10_000, vacant, ships, prefer: 'property' })).toEqual({
      kind: 'property',
      propertyId: 'p-tenement',
      priceOboles: 1_800,
    });
    expect(chooseAsset({ spendable: 10_000, vacant, ships, prefer: 'ship' })).toEqual({
      kind: 'ship',
      classId: 'round_ship',
      costOboles: 6_000,
    });
    expect(chooseAsset({ spendable: 5_999, vacant, ships, prefer: 'ship' })).toEqual({
      kind: 'ship',
      classId: 'coaster',
      costOboles: 2_400,
    });
    // À prix égal, le premier lot.
    expect(chooseAsset({ spendable: 1_799, vacant, ships, prefer: 'property' })).toEqual({
      kind: 'property',
      propertyId: 'p-town-1',
      priceOboles: 600,
    });
  });

  it('l’autre genre quand le préféré ne se paie pas ou manque ; rien sous le moins cher', () => {
    expect(chooseAsset({ spendable: 2_000, vacant, ships, prefer: 'ship' })).toMatchObject({
      kind: 'property',
      propertyId: 'p-tenement',
    });
    expect(chooseAsset({ spendable: 9_000, vacant: [], ships, prefer: 'property' })).toMatchObject({
      kind: 'ship',
      classId: 'round_ship',
    });
    // Une cité sans port n'offre aucun navire.
    expect(
      chooseAsset({ spendable: 9_000, vacant: [], ships: [], prefer: 'ship' }),
    ).toBeUndefined();
    for (const spendable of [599, 0, -1_000])
      expect(chooseAsset({ spendable, vacant, ships, prefer: 'property' })).toBeUndefined();
    // Juste le prix : il s'achète.
    expect(chooseAsset({ spendable: 600, vacant, ships, prefer: 'ship' })).toMatchObject({
      kind: 'property',
      priceOboles: 600,
    });
  });

  it('au plus `FLEET_MAX` navires, et aucun dans une cité sans port', () => {
    expect(FLEET_MAX).toBeGreaterThan(0);
    expect(shipsOnOffer(true, 0).length).toBeGreaterThan(0);
    expect(shipsOnOffer(true, 0).every((ship) => ship.capacityUnits > 0)).toBe(true);
    expect(shipsOnOffer(true, FLEET_MAX - 1).length).toBeGreaterThan(0);
    expect(shipsOnOffer(true, FLEET_MAX)).toEqual([]);
    expect(shipsOnOffer(false, 0)).toEqual([]);
    // Au-delà, le surplus ne va plus qu'aux biens, ou reste en trésorerie.
    expect(
      chooseAsset({
        spendable: 9_000,
        vacant: [],
        ships: shipsOnOffer(true, FLEET_MAX),
        prefer: 'ship',
      }),
    ).toBeUndefined();
  });

  it('au plus quatre biens détenus : au-delà, le surplus va au navire ou reste en trésorerie', () => {
    expect(ESTATES_MAX).toBe(4);
    expect(propertiesOnOffer(vacant, ESTATES_MAX - 1)).toEqual(vacant);
    expect(propertiesOnOffer(vacant, ESTATES_MAX)).toEqual([]);
    expect(
      chooseAsset({
        spendable: 10_000,
        vacant: propertiesOnOffer(vacant, ESTATES_MAX),
        ships: shipsOnOffer(true, 0),
        prefer: 'property',
      }),
    ).toMatchObject({ kind: 'ship', classId: 'round_ship' });
    expect(
      chooseAsset({
        spendable: 10_000,
        vacant: propertiesOnOffer(vacant, ESTATES_MAX),
        ships: shipsOnOffer(true, FLEET_MAX),
        prefer: 'property',
      }),
    ).toBeUndefined();
  });

  it('l’entretien des navires est dû dès la clôture qui suit leur achat, par maison ou pour toutes', () => {
    const reinvest = newReinvest();
    const [before, at, after] = [new Date(0), new Date(1_000), new Date(2_000)];
    reinvest.fleet.push(
      { houseId: 'a', classId: 'coaster', boughtAt: at },
      { houseId: 'b', classId: 'round_ship', boughtAt: before },
    );
    const upkeep = (id: string) =>
      config.ships.classes.find((each) => each.id === id)?.dailyUpkeepOboles ?? NaN;
    expect(fleetUpkeepDue(reinvest, { close: before })).toBe(0);
    expect(fleetUpkeepDue(reinvest, { close: at })).toBe(upkeep('round_ship'));
    expect(fleetUpkeepDue(reinvest, { close: after })).toBe(
      upkeep('coaster') + upkeep('round_ship'),
    );
    expect(fleetUpkeepDue(reinvest, { houseId: 'a' })).toBe(upkeep('coaster'));
    expect(fleetUpkeepDue(reinvest, { close: after, houseId: 'b' })).toBe(upkeep('round_ship'));
  });
});
