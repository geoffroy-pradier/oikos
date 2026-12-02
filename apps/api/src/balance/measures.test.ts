import { describe, expect, it } from 'vitest';
import { config, recipeOf } from './city';
import {
  basketDriftBps,
  excusedByLoss,
  excusedShareBps,
  giniSpan,
  laborCost,
  lostCargoPerCarrier,
  median,
  netInputs,
  recipeMargins,
  templeExposureBps,
  templeNet,
  type DayMeasure,
} from './measures';

const day = (extra: Partial<DayMeasure> = {}): DayMeasure => ({
  day: 0,
  supply: {},
  basket: {},
  population: {},
  coverage: {},
  flows: {},
  traded: {},
  bought: {},
  labor: {},
  gini: {},
  ...extra,
});
const upkeepOf = (recipeId: string) =>
  config.sites.upkeep.dailyOboles[recipeOf(recipeId).siteType] ?? 0;
const perDay = (recipeId: string) => 1440 / recipeOf(recipeId).durationMinutes;

describe('excusedShareBps', () => {
  const days = Array.from({ length: 30 }, (_, index) => index + 10);

  it('compte les jours-cités excusés : six jours de grâce d’une cité sur quatre cités et trente jours', () => {
    // 6 jours-cités sur 120 : 500 points de base.
    expect(
      excusedShareBps(
        [{ slug: 'halos', day: 20 }],
        ['kalliste', 'elaia', 'ampelos', 'halos'],
        days,
      ),
    ).toBe(500);
  });

  it('ne compte pas les jours hors de la période mesurée, ni deux fois un jour excusé par deux pertes', () => {
    const slugs = ['halos'];
    expect(excusedShareBps([{ slug: 'halos', day: 2 }], slugs, days)).toBe(0);
    // Une perte au jour 8 excuse les jours 8 à 13 : seuls 10 à 13 sont mesurés ; deux pertes qui se recouvrent n'en font qu'une.
    expect(excusedShareBps([{ slug: 'halos', day: 8 }], slugs, days)).toBe(1_334);
    const overlap = [
      { slug: 'halos', day: 20 },
      { slug: 'halos', day: 22 },
    ];
    expect(excusedShareBps(overlap, slugs, days)).toBe(Math.ceil((8 * 10_000) / 30));
  });

  it('rend zéro sans perte, sans cité ou sans jour', () => {
    expect(excusedShareBps([], ['halos'], days)).toBe(0);
    expect(excusedShareBps([{ slug: 'halos', day: 20 }], [], days)).toBe(0);
    expect(excusedShareBps([{ slug: 'halos', day: 20 }], ['halos'], [])).toBe(0);
  });
});

describe('giniSpan', () => {
  it('Gini du premier et du dernier jour mesurés, par cité et pour le monde ; inconnu sans mesure', () => {
    const span = giniSpan([
      day({ gini: { kalliste: 1000, world: 3000 } }),
      day({ gini: { kalliste: 9999, world: 9999 } }),
      day({ gini: { kalliste: 1800, world: null } }),
    ]);
    expect(span['kalliste']).toEqual({ first: 1000, last: 1800 });
    expect(span['world']).toEqual({ first: 3000, last: null });
    expect(span['elaia']).toEqual({ first: null, last: null });
    expect(giniSpan([])['world']).toEqual({ first: null, last: null });
  });
});

describe('templeNet', () => {
  it('principal du temple encore dû et intérêts détruits, sommés sur les jours mesurés du monde', () => {
    const net = templeNet([
      day({
        flows: {
          world: { faucet_temple_loans: 9_000, sink_upkeep: -50 },
          elaia: { faucet_temple_loans: 4_000 },
        },
      }),
      day({ flows: { world: { faucet_temple_loans: -3_000, sink_temple_interest: -120 } } }),
      day({ flows: { world: { sink_temple_interest: -80 } } }),
      day(),
    ]);
    // Le robinet est net du principal remboursé ; seul le monde compte, jamais une cité.
    expect(net).toEqual({ faucet: 6_000, interest: 200 });
    expect(templeNet([])).toEqual({ faucet: 0, interest: 0 });
  });
});

describe('lostCargoPerCarrier', () => {
  const losses = [
    { day: 29, oboles: 5_000 },
    { day: 30, oboles: 1_000 },
    { day: 39, oboles: 1_346 },
    { day: 40, oboles: 9_999 },
  ];

  it('ne compte que les pertes des dix derniers jours jusqu’au dernier, par armateur et par jour', () => {
    // Jours 30 à 39 : 2 346 oboles, pour 29 armateurs sur 10 jours.
    expect(lostCargoPerCarrier(losses, 39, 10, 29)).toBeCloseTo(2_346 / 290, 10);
  });

  it('rend zéro sans perte dans la fenêtre, sans armateur ou sans fenêtre', () => {
    expect(lostCargoPerCarrier(losses, 20, 10, 29)).toBe(0);
    expect(lostCargoPerCarrier(losses, 39, 10, 0)).toBe(0);
    expect(lostCargoPerCarrier(losses, 39, 0, 29)).toBe(0);
  });
});

describe('templeExposureBps', () => {
  it('rapporte le principal encore dû à la masse, arrondi au point de base supérieur', () => {
    expect(templeExposureBps(107_000, 2_293_840)).toBe(467);
    expect(templeExposureBps(1, 2_293_840)).toBe(1);
    expect(templeExposureBps(0, 2_293_840)).toBe(0);
  });

  it('rend zéro sans masse plutôt que de diviser par zéro', () => {
    expect(templeExposureBps(5_000, 0)).toBe(0);
  });
});

describe('excusedByLoss', () => {
  const losses = [{ slug: 'halos', day: 12 }];

  it('excuse la cité privée d’une livraison le jour prévu et les cinq suivants, pas avant ni après', () => {
    expect([11, 12, 13, 17, 18].map((day) => excusedByLoss(losses, 'halos', day))).toEqual([
      false,
      true,
      true,
      true,
      false,
    ]);
  });

  it('n’excuse aucune autre cité, ni aucun jour sans perte', () => {
    expect(excusedByLoss(losses, 'elaia', 12)).toBe(false);
    expect(excusedByLoss([], 'halos', 12)).toBe(false);
  });
});

describe('laborCost', () => {
  it('salaire moyen des jours connus, hébergement au prorata des employés sans logement', () => {
    const days = [
      day({ labor: { a: { wage: 4, lodging: 3, employed: 10, unhoused: 5 } } }),
      day({ labor: { a: { wage: 6, lodging: 1, employed: 10, unhoused: 0 } } }),
      day(),
    ];
    // (3 × 5 + 1 × 0) ÷ 20 employés-jours
    expect(laborCost(days, 'a')).toEqual({ wage: 5, lodging: 0.75 });
    expect(laborCost(days, 'b')).toEqual({ wage: 0, lodging: 0 });
  });
});

describe('recipeMargins', () => {
  // Kallistè : du blé à 5 et de la farine à 12 échangés sur son marché ; les maisons y ont payé leur blé 7.
  const traded = {
    kalliste: {
      wheat: { turnover: 500, volume: 100 },
      flour: { turnover: 1200, volume: 100 },
    },
  };
  const bought = { kalliste: { wheat: { turnover: 350, volume: 50 } } };
  const labor = { kalliste: { wage: 4, lodging: 2, employed: 10, unhoused: 5 } };
  const margins = recipeMargins([day({ traded, bought, labor })]);
  const worker = 4 + (2 * 5) / 10;

  it('matière première : ventes au prix moyen, moins entretien, salaires et part d’hébergement', () => {
    const field = recipeOf('grow_wheat');
    const sales = (field.outputs[0]?.quantity ?? 0) * 5 * perDay('grow_wheat');
    expect(margins['kalliste']?.['grow_wheat']).toBe(
      Math.round(sales - upkeepOf('grow_wheat') - field.workers * worker),
    );
  });

  it('atelier : intrants au prix payé par les maisons, pas au prix moyen des échanges', () => {
    const mill = recipeOf('mill_flour');
    const flour = (mill.outputs[0]?.quantity ?? 0) * 12;
    const wheat = (mill.inputs[0]?.quantity ?? 0) * 7;
    expect(margins['kalliste']?.['mill_flour']).toBe(
      Math.round(
        (flour - wheat) * perDay('mill_flour') - upkeepOf('mill_flour') - mill.workers * worker,
      ),
    );
  });

  it('intrant sans achat de maison dans la cité : ses échanges, avant les achats du monde', () => {
    const bake = recipeOf('bake_bread');
    const [mine, world] = [
      recipeMargins([day({ traded, labor })])['kalliste']?.['bake_bread'],
      recipeMargins([
        day({ traded, labor, bought: { world: { flour: { turnover: 2000, volume: 100 } } } }),
      ])['kalliste']?.['bake_bread'],
    ];
    expect(world).toBe(mine);
    expect(bake.inputs.map((stack) => stack.goodId)).toContain('flour');
  });

  it('sans échange : prix du monde, sinon prix de référence ; matières premières du seul terroir', () => {
    const press = recipeOf('press_oil');
    const reference = (goodId: string) =>
      config.goods.find((good) => good.id === goodId)?.referencePriceOboles ?? 0;
    const value = (stacks: readonly { goodId: string; quantity: number }[]) =>
      stacks.reduce((sum, stack) => sum + stack.quantity * reference(stack.goodId), 0);
    // Elaia n'a ni échange ni marché du travail : pas de salaire connu.
    expect(margins['elaia']?.['press_oil']).toBe(
      Math.round(
        (value(press.outputs) - value(press.inputs)) * perDay('press_oil') - upkeepOf('press_oil'),
      ),
    );
    expect(margins['elaia']?.['catch_fish']).toBeUndefined();
    expect(margins['halos']?.['catch_fish']).toBeDefined();
  });

  it('monde : toutes les recettes, aux prix et au marché du travail du monde', () => {
    const world = recipeMargins([
      day({
        traded: { world: traded.kalliste },
        bought: { world: bought.kalliste },
        labor: { world: labor.kalliste },
      }),
    ])['world'];
    expect(world?.['mill_flour']).toBe(margins['kalliste']?.['mill_flour']);
    expect(world?.['grow_wheat']).toBe(margins['kalliste']?.['grow_wheat']);
    expect(Object.keys(world ?? {}).sort()).toEqual(config.recipes.map((r) => r.id).sort());
  });
});

describe('median', () => {
  it('valeur du milieu, ou moyenne des deux du milieu', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(() => median([])).toThrow();
  });
});

describe('basketDriftBps', () => {
  // Chaque bien du panier échangé à son prix de référence, un jour sur deux à un prix plus haut d'un dixième.
  const at = (factor: number) =>
    day({
      traded: {
        a: Object.fromEntries(
          config.priceIndex.basket.map(({ goodId }) => {
            const price =
              config.goods.find((good) => good.id === goodId)?.referencePriceOboles ?? 0;
            return [goodId, { turnover: Math.round(price * factor * 100), volume: 100 }];
          }),
        ),
      },
    });

  it('écart du coût du panier des derniers jours sur les premiers, chaque fenêtre au prix moyen de ses échanges', () => {
    expect(basketDriftBps([at(1), at(1), at(1), at(1)], 'a', 2)).toBe(0);
    // Fenêtre de début : 1 et 1,1 (1,05 en moyenne) ; de fin : 1,1 et 1,1.
    expect(basketDriftBps([at(1), at(1.1), at(1.1), at(1.1)], 'a', 2)).toBe(476);
    expect(basketDriftBps([at(1.1), at(1), at(1), at(1)], 'a', 2)).toBeLessThan(0);
  });

  it('null quand un bien du panier ne s’est pas échangé dans une des deux fenêtres', () => {
    const [first] = config.priceIndex.basket;
    const missing = at(1);
    delete missing.traded['a']?.[first?.goodId ?? ''];
    expect(basketDriftBps([missing, missing, at(1), at(1)], 'a', 2)).toBeNull();
    expect(basketDriftBps([at(1), at(1)], 'b', 1)).toBeNull();
  });
});

describe('netInputs', () => {
  it('intrants d’un jour de cycles pleins que les maisons ne produisent pas elles-mêmes', () => {
    const mill = recipeOf('mill_flour');
    const bakery = recipeOf('bake_bread');
    const field = recipeOf('grow_wheat');
    const inputs = netInputs([
      { name: 'meunier', count: 2, sites: ['grow_wheat', 'mill_flour', 'mill_flour'] },
      { name: 'boulanger', count: 1, sites: ['bake_bread'] },
    ]);
    const daily = (recipe: typeof mill, goodId: string, side: 'inputs' | 'outputs') =>
      (recipe[side].find((stack) => stack.goodId === goodId)?.quantity ?? 0) *
      (1440 / recipe.durationMinutes);
    // Deux moulins par maison boivent plus de blé que son champ n'en récolte ; leur farine nourrit le fournil.
    expect(inputs.get('wheat')).toBe(
      2 * (2 * daily(mill, 'wheat', 'inputs') - daily(field, 'wheat', 'outputs')),
    );
    expect(daily(bakery, 'flour', 'inputs')).toBeLessThan(4 * daily(mill, 'flour', 'outputs'));
    expect(inputs.has('flour')).toBe(false);
    expect(inputs.get('charcoal')).toBe(daily(bakery, 'charcoal', 'inputs'));
    expect(netInputs([])).toEqual(new Map());
  });
});
