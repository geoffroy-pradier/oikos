import { describe, expect, it } from 'vitest';
import { config, setOwedToLoans, type City } from './city';
import { bankerOf, hasRole, pledgeOffer, templeAsk, TEMPLE_EVERY } from './finance';

/*
 * Choix de la finance du banc (#764) : ce que le banc demande au temple et ce qu'une banque prête sur gage.
 */
const RULES = {
  policyRateBps: 800,
  termDays: [7, 28, 14],
  principalCaps: [
    { minHonor: 0, maxPrincipal: 3_000 },
    { minHonor: 100, maxPrincipal: 8_000 },
  ],
};

describe('templeAsk', () => {
  it('demande le plafond du palier de Timè de la maison, pour la plus courte durée, au taux directeur', () => {
    expect(templeAsk(RULES, 0)).toEqual({ principal: 3_000, termDays: 7, rateBps: 800 });
    expect(templeAsk(RULES, 99)?.principal).toBe(3_000);
    expect(templeAsk(RULES, 100)?.principal).toBe(8_000);
  });

  it('ne demande rien sous le premier palier ni à plafonds nuls', () => {
    expect(templeAsk(RULES, -1)).toBeNull();
    expect(
      templeAsk({ ...RULES, principalCaps: [{ minHonor: 0, maxPrincipal: 0 }] }, 500),
    ).toBeNull();
  });
});

describe('défaut d’un prêt du temple (#1244)', () => {
  const rules = config.templeTreasury;

  const templeRules = () => {
    if (!rules) throw new Error('No temple treasury in the played configuration');
    return rules;
  };

  it('le temple prête sans gage à une maison sans Timè : au plus le premier palier, 3 000 oboles', () => {
    expect(templeAsk(templeRules(), 0)?.principal).toBe(3_000);
  });

  it('un défaut, à la Timè de la configuration, ferme le temple à la maison qui n’avait aucune Timè', () => {
    const loss = templeRules().defaultHonorLoss ?? 0;
    // La perte est celle de #765 (300), pas nulle : une perte nulle laisserait la maison rouvrir un prêt aussitôt.
    expect(loss).toBeGreaterThan(0);
    expect(templeAsk(templeRules(), 0 - loss)).toBeNull();
  });

  it('la perte d’un défaut est celle d’une dérobade : trois liturgies accomplies rouvrent le temple, deux non', () => {
    const loss = templeRules().defaultHonorLoss ?? 0;
    const [gain, evasion] = [
      config.liturgies?.honorGain ?? 0,
      config.liturgies?.evasionHonorLoss ?? 0,
    ];
    expect(loss).toBe(evasion);
    const afterLiturgies = (count: number) => templeAsk(templeRules(), 0 - loss + count * gain);
    expect(afterLiturgies(2)).toBeNull();
    expect(afterLiturgies(3)?.principal).toBe(3_000);
  });
});

describe('pledgeOffer', () => {
  const stock = [
    { goodId: 'bread', free: 100, reference: 10 },
    { goodId: 'wine', free: 41, reference: 30 },
    { goodId: 'salt', free: 1, reference: 500 },
  ];

  it('gage la moitié du stock libre du bien qui vaut le plus, et prête la moitié de sa valeur de référence', () => {
    // vin : 20 unités à 30 = 600 ; pain : 50 à 10 = 500 ; sel : une unité libre ne se partage pas.
    expect(pledgeOffer(stock, 10_000)).toEqual({ goodId: 'wine', quantity: 20, principal: 300 });
  });

  it('prête au plus ce que la banque peut encore prêter, et rien si elle ne peut rien', () => {
    expect(pledgeOffer(stock, 120)?.principal).toBe(120);
    expect(pledgeOffer(stock, 0)).toBeNull();
    expect(pledgeOffer([{ goodId: 'salt', free: 1, reference: 500 }], 10_000)).toBeNull();
    expect(pledgeOffer([], 10_000)).toBeNull();
  });
});

describe('hasRole', () => {
  it('désigne une maison sur `every`, au rang `offset`', () => {
    const ranks = Array.from({ length: 12 }, (_, rank) => rank).filter((rank) =>
      hasRole(rank, TEMPLE_EVERY, 1),
    );
    expect(ranks).toEqual([1, 5, 9]);
  });
});

describe('reste dû des prêts (#1244)', () => {
  // Deux cités d'un même monde partagent le reste dû ; un autre monde ne le voit pas.
  const city = (owed: Map<string, number>) => ({ owed }) as City;

  it('est tenu par le monde joué : ses cités le partagent, un autre monde ne le voit pas', () => {
    const world = new Map<string, number>();
    const [kalliste, elaia, other] = [city(world), city(world), city(new Map())];
    setOwedToLoans(kalliste, 'maison', 3_000);
    expect(elaia.owed.get('maison')).toBe(3_000);
    expect(other.owed.has('maison')).toBe(false);
    setOwedToLoans(elaia, 'maison', 0);
    expect(kalliste.owed.get('maison')).toBe(0);
  });
});

describe('bankerOf', () => {
  const funded = [
    { house: { houseId: 'coffre' }, spendable: 9_000 },
    { house: { houseId: 'riche' }, spendable: 7_000 },
    { house: { houseId: 'pauvre' }, spendable: 4_000 },
  ];

  it('prend la plus riche qui paie, jamais une maison qui esquive par le coffre, même sans banque encore (#1150)', () => {
    const vaulter = (houseId: string) => houseId === 'coffre';
    expect(bankerOf(funded, 5_000, vaulter)?.house.houseId).toBe('riche');
    expect(bankerOf(funded, 8_000, vaulter)).toBeUndefined();
    expect(bankerOf(funded, 8_000, () => false)?.house.houseId).toBe('coffre');
  });
});
