import { describe, expect, it } from 'vitest';
import {
  parseBankOffers,
  parseBankRules,
  parseBanks,
  parseBorrowerShips,
  parseDeposits,
  parseLoanOffers,
  parseMyBank,
} from './banks';

const bank = (extra = {}) => ({
  id: 'b1',
  city_id: 'c1',
  house_id: 'h2',
  name: 'Trapeza',
  deposit_rate_bps: 300,
  loan_rate_bps: 900,
  ...extra,
});

describe('lectures des banques (#733)', () => {
  it('lit les banques triées par nom, et refuse une ligne illisible', () => {
    expect(parseBanks([bank({ id: 'b2', name: 'Zeta' }), bank()])?.map((b) => b.name)).toEqual([
      'Trapeza',
      'Zeta',
    ]);
    expect(parseBanks([bank({ deposit_rate_bps: 'x' })])).toBeNull();
    expect(parseBanks([bank({ deposit_rate_bps: -1 })])).toBeNull();
  });

  it('range les dépôts par banque, avec la couverture de la banque (#1402)', () => {
    const row = { id: 'd1', bank_id: 'b1', balance: 12, coverage_bps: 6_663 };
    expect(parseDeposits([row])?.get('b1')).toEqual({ balance: 12, coverageBps: 6_663 });
    expect(parseDeposits([{ ...row, balance: 0, coverage_bps: null }])?.get('b1')).toEqual({
      balance: 0,
      coverageBps: null,
    });
    expect(parseDeposits([{ ...row, balance: 1.5 }])).toBeNull();
    // Bornée à 100 % par la base : au-delà, ou sans la colonne, la ligne est illisible.
    expect(parseDeposits([{ ...row, coverage_bps: 10_001 }])).toBeNull();
    expect(parseDeposits([{ id: 'd1', bank_id: 'b1', balance: 12 }])).toBeNull();
  });
});

describe('règles et banque de la maison (#733)', () => {
  it('distingue des règles fermées (aucune ligne) de règles illisibles', () => {
    expect(parseBankRules([])).toBe('closed');
    expect(parseBankRules([{ charter_fee_oboles: 'x' }])).toBeNull();
    expect(parseBankRules(null)).toBeNull();
  });

  it('distingue l’absence de banque d’une ligne illisible', () => {
    expect(parseMyBank([])).toBe('none');
    expect(parseMyBank([{ id: 'b1', vault: -1 }])).toBeNull();
  });

  it('lit une réserve nulle (sans section banks, la vue la rend nulle) comme une réserve de zéro', () => {
    const row = {
      id: 'b1',
      name: 'Trapeza',
      deposit_rate_bps: 100,
      loan_rate_bps: 400,
      vault: 7200,
      required_reserve: null,
      deposits: 0,
      depositors: 0,
      loans: 0,
    };
    expect(parseMyBank([row])).toMatchObject({ requiredReserve: 0, vault: 7200 });
  });
});

const offer = (extra = {}) => ({
  id: 'o1',
  bank_name: 'Trapeza',
  bank_city_id: 'c1',
  principal: 600,
  rate_bps: 800,
  term_days: 10,
  interest: 14,
  collateral_kind: 'stock',
  collateral_city_id: 'c1',
  collateral_good_id: 'wheat',
  collateral_quantity: 40,
  collateral_property_id: null,
  collateral_ship_id: null,
  collateral_to_city_id: null,
  status: 'open',
  created_at: '2999-01-01T00:00:00+00:00',
  ...extra,
});

describe('offres de prêt reçues (#733)', () => {
  it('lit les garanties de stock, de logement et de voyage, les offres ouvertes seulement', () => {
    const parsed = parseLoanOffers([
      offer(),
      offer({
        id: 'o2',
        collateral_kind: 'property',
        collateral_city_id: null,
        collateral_good_id: null,
        collateral_quantity: null,
        collateral_property_id: 'p1',
        created_at: '2999-01-02T00:00:00+00:00',
      }),
      offer({
        id: 'o3',
        collateral_kind: 'voyage',
        collateral_good_id: null,
        collateral_quantity: null,
        collateral_ship_id: 's1',
        collateral_to_city_id: 'c2',
      }),
      offer({ id: 'o4', status: 'accepted' }),
    ]);
    expect(parsed?.map((o) => [o.id, o.collateral.kind])).toEqual([
      ['o2', 'property'],
      ['o1', 'stock'],
      ['o3', 'voyage'],
    ]);
    expect(parsed?.[2]?.collateral).toEqual({
      kind: 'voyage',
      shipId: 's1',
      fromCityId: 'c1',
      toCityId: 'c2',
    });
  });

  it('refuse une offre dont la garantie est incomplète', () => {
    expect(parseLoanOffers([offer({ collateral_good_id: null })])).toBeNull();
    expect(parseLoanOffers([offer({ collateral_kind: 'voyage' })])).toBeNull();
  });
});

describe('offres de la banque (#733)', () => {
  it('lit l’emprunteur des offres ouvertes seulement, et refuse une garantie incomplète', () => {
    const row = (extra = {}) => ({
      ...offer(),
      bank_name: undefined,
      bank_city_id: undefined,
      borrower_house_id: 'h2',
      ...extra,
    });
    expect(
      parseBankOffers([row(), row({ id: 'o2', status: 'withdrawn' })])?.map((o) => o.borrowerId),
    ).toEqual(['h2']);
    expect(parseBankOffers([row({ collateral_good_id: null })])).toBeNull();
    expect(parseBankOffers([row({ borrower_house_id: null })])).toBeNull();
  });
});

describe('navires à quai d’un emprunteur (#1147)', () => {
  const ship = (extra = {}) => ({
    id: 's2',
    house_id: 'h2',
    class_id: 'coaster',
    docked_city_id: 'c1',
    ...extra,
  });
  it('rend les navires de la maison, par identifiant', () => {
    expect(
      parseBorrowerShips(
        [ship(), ship({ id: 's1', docked_city_id: 'c2' }), ship({ id: 's0', house_id: 'h9' })],
        'h2',
      ),
    ).toEqual([
      { id: 's1', classId: 'coaster', dockedCityId: 'c2' },
      { id: 's2', classId: 'coaster', dockedCityId: 'c1' },
    ]);
  });
  it('refuse une ligne illisible, un navire en mer compris', () => {
    expect(parseBorrowerShips([ship({ docked_city_id: null })], 'h2')).toBeNull();
    expect(parseBorrowerShips(null, 'h2')).toBeNull();
  });
});
