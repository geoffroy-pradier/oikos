import { describe, expect, it } from 'vitest';
import { INITIAL_CONFIG, validateConfig, type Merchants } from './index';

const base = () =>
  structuredClone(INITIAL_CONFIG) as Record<string, unknown> & { merchants: Merchants };
const fieldsOf = (merchants: unknown) => {
  const result = validateConfig({ ...base(), merchants });
  return result.ok ? [] : result.errors.map((error) => error.split(':')[0]);
};
const merchants = () => base().merchants;
const phoenician = () => {
  const model = merchants().models['phoenician'];
  if (!model) throw new Error('phoenician expected in the initial config');
  return model;
};
const withModel = (model: unknown) => fieldsOf({ ...merchants(), models: { phoenician: model } });

describe('marchands PNJ (8.1, #744)', () => {
  it('la configuration initiale ouvre deux marchands, qui achètent et vendent, et dont les écarts ne se croisent pas (#765)', () => {
    const result = validateConfig(INITIAL_CONFIG);
    if (!result.ok) throw new Error(result.errors.join('\n'));
    const models = result.config.merchants?.models ?? {};
    expect(Object.keys(models).sort()).toEqual(['phoenician', 'pontic']);
    // Une escale par marchand tous les quatre jours de jeu en moyenne, dans une cité tirée parmi celles du monde.
    for (const model of Object.values(models)) expect(model?.probabilityBps).toBe(2_500);
    const offers = Object.values(models).flatMap((model) => model?.offers ?? []);
    expect([...new Set(offers.map((offer) => offer.side))].sort()).toEqual(['buy', 'sell']);
    // Aucun bien n'est acheté par un marchand et vendu par un autre (5.5, #1151).
    const bought = new Set(offers.filter((o) => o.side === 'buy').map((o) => o.goodId));
    expect(offers.filter((o) => o.side === 'sell' && bought.has(o.goodId))).toEqual([]);
  });

  it('une version publiée avant les marchands reste lisible, sans section', () => {
    const older: Record<string, unknown> = base();
    delete older['merchants'];
    const result = validateConfig(older);
    if (!result.ok) throw new Error(result.errors.join('\n'));
    expect(result.config.merchants).toBeUndefined();
  });

  it('délai, probabilité, durée, quantité et écart de prix bornés', () => {
    expect(fieldsOf(merchants())).toEqual([]);
    for (const value of [0, 31, 1.5])
      expect(fieldsOf({ ...merchants(), planningLeadDays: value })).toEqual([
        'merchants.planningLeadDays',
      ]);
    for (const [key, value] of [
      ['probabilityBps', -1],
      ['probabilityBps', 10_001],
      ['minDays', 0],
      ['maxDays', 31],
    ] as const)
      expect([key, withModel({ ...phoenician(), [key]: value })]).toEqual([
        key,
        [`merchants.models.phoenician.${key}`],
      ]);
    const offer = phoenician().offers[0];
    for (const [key, value] of [
      ['minQuantity', 0],
      ['maxQuantity', 1_000_001],
      ['minPriceBps', 99],
      ['maxPriceBps', 100_001],
      ['side', 'lend'],
    ] as const)
      expect([key, withModel({ ...phoenician(), offers: [{ ...offer, [key]: value }] })]).toEqual([
        key,
        [`merchants.models.phoenician.offers[0].${key}`],
      ]);
    expect(withModel({ ...phoenician(), offers: [] })).toEqual([
      'merchants.models.phoenician.offers',
    ]);
    expect(fieldsOf({ ...merchants(), models: { Phoenician: phoenician() } })).toEqual([
      'merchants.models.Phoenician',
    ]);
    // Vingt marchands au plus.
    const many = (count: number) =>
      Object.fromEntries(Array.from({ length: count }, (_, n) => [`m${n}`, phoenician()]));
    expect(fieldsOf({ ...merchants(), models: many(20) })).toEqual([]);
    expect(fieldsOf({ ...merchants(), models: many(21) })).toEqual(['merchants.models']);
  });

  it('minimum au plus égal au maximum, bien connu, une fois par sens, montant sûr', () => {
    const [buy, sell] = phoenician().offers;
    if (!buy || !sell) throw new Error('two offers expected');
    expect(withModel({ ...phoenician(), minDays: 3, maxDays: 2 })).toEqual([
      'merchants.models.phoenician.maxDays',
    ]);
    const offers = (...list: unknown[]) => withModel({ ...phoenician(), offers: list });
    expect(offers({ ...buy, minQuantity: 10, maxQuantity: 9 })).toEqual([
      'merchants.models.phoenician.offers[0].maxQuantity',
    ]);
    expect(offers({ ...buy, minPriceBps: 10_000, maxPriceBps: 9_999 })).toEqual([
      'merchants.models.phoenician.offers[0].maxPriceBps',
    ]);
    expect(offers({ ...buy, goodId: 'unobtainium' })).toEqual([
      'merchants.models.phoenician.offers[0].goodId',
    ]);
    // Le même bien dans les deux sens est admis, revendu strictement plus cher qu'il n'est acheté ; deux fois dans le
    // même sens, non. Les prix affichés étant arrondis contre la monnaie, l'achat reste alors sous la vente.
    const resold = (minPriceBps: number) => ({
      ...sell,
      goodId: buy.goodId,
      minPriceBps,
      maxPriceBps: 20_000,
    });
    expect(offers(buy, resold(buy.maxPriceBps + 1))).toEqual([]);
    expect(offers(buy, resold(buy.maxPriceBps))).toEqual([
      'merchants.models.phoenician.offers[1].minPriceBps',
    ]);
    expect(offers(resold(buy.minPriceBps), buy)).toEqual([
      'merchants.models.phoenician.offers[0].minPriceBps',
    ]);
    expect(offers(buy, sell, { ...buy })).toEqual(['merchants.models.phoenician.offers[2].goodId']);
    // Un prix affiché au plus haut fois la quantité au plus haut doit rester un entier sûr.
    const goods = (base()['goods'] as { id: string; referencePriceOboles: number }[]).map((good) =>
      good.id === buy.goodId ? { ...good, referencePriceOboles: 9_007_199_254 } : good,
    );
    const big = { ...buy, maxQuantity: 1_000_000, maxPriceBps: 100_000 };
    const result = validateConfig({
      ...base(),
      goods,
      merchants: { ...merchants(), models: { phoenician: { ...phoenician(), offers: [big] } } },
    });
    expect(result.ok ? [] : result.errors.map((error) => error.split(':')[0])).toEqual([
      'merchants.models.phoenician.offers[0].maxQuantity',
    ]);
  });

  it('sur tous les marchands, un bien n’est jamais acheté aussi cher qu’il est revendu (#1151), dans les deux ordres', () => {
    const [buy, sell] = phoenician().offers;
    if (!buy || !sell) throw new Error('two offers expected');
    // L'exemple de la relecture : l'un achète l'huile jusqu'à 11 500 pb, l'autre la vend dès 10 000 pb.
    expect(buy).toMatchObject({ goodId: 'olive_oil', side: 'buy', maxPriceBps: 11_500 });
    const seller = (minPriceBps: number) => ({
      ...phoenician(),
      offers: [sell, { ...sell, goodId: buy.goodId, minPriceBps, maxPriceBps: 20_000 }],
    });
    // Le vendeur nommé avant puis après l'acheteur, dans l'ordre des clés comme dans l'ordre alphabétique.
    for (const [first, second] of [
      ['aegean', 'zakynthian'],
      ['zakynthian', 'aegean'],
    ] as const) {
      const pair = (minPriceBps: number) =>
        fieldsOf({
          ...merchants(),
          models: { [first]: seller(minPriceBps), [second]: phoenician() },
        });
      expect(pair(10_000)).toEqual([`merchants.models.${first}.offers[1].minPriceBps`]);
      expect(pair(buy.maxPriceBps)).toEqual([`merchants.models.${first}.offers[1].minPriceBps`]);
      expect(pair(buy.maxPriceBps + 1)).toEqual([]);
      const swapped = fieldsOf({
        ...merchants(),
        models: { [first]: phoenician(), [second]: seller(10_000) },
      });
      expect(swapped).toEqual([`merchants.models.${second}.offers[1].minPriceBps`]);
    }
    // L'écart d'achat le plus haut compte, pas celui du premier acheteur rencontré.
    const cheapBuyer = { ...phoenician(), offers: [{ ...buy, maxPriceBps: 9_500 }] };
    expect(
      fieldsOf({
        ...merchants(),
        models: { cheap: cheapBuyer, seller: seller(10_000), phoenician: phoenician() },
      }),
    ).toEqual(['merchants.models.seller.offers[1].minPriceBps']);
    expect(
      fieldsOf({ ...merchants(), models: { cheap: cheapBuyer, seller: seller(10_000) } }),
    ).toEqual([]);
  });

  it('négociation (#745) : bornée, concession de départ au plus égale à la plus haute, absente avant elle', () => {
    const terms = merchants().negotiation;
    if (!terms) throw new Error('negotiation expected in the initial config');
    const negotiate = (patch: Record<string, unknown>) =>
      fieldsOf({ ...merchants(), negotiation: { ...terms, ...patch } });
    for (const [key, value] of [
      ['roundsPerDay', 0],
      ['roundsPerDay', 11],
      ['baseConcessionBps', -1],
      ['honorConcessionBpsPer1000', 5_001],
      ['abandonPenaltyBps', 0.5],
      ['maxConcessionBps', 5_001],
    ] as const)
      expect([key, negotiate({ [key]: value })]).toEqual([key, [`merchants.negotiation.${key}`]]);
    expect(negotiate({ unknown: 1 })).toEqual(['merchants.negotiation']);
    expect(negotiate({ baseConcessionBps: 500, maxConcessionBps: 500 })).toEqual([]);
    expect(negotiate({ baseConcessionBps: 501, maxConcessionBps: 500 })).toEqual([
      'merchants.negotiation.maxConcessionBps',
    ]);
    const older = merchants() as Partial<Merchants>;
    delete older.negotiation;
    expect(fieldsOf(older)).toEqual([]);
  });
});
