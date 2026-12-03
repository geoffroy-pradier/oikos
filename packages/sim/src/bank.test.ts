import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  bankDepositInterest,
  bankEquity,
  bankFreeCapital,
  bankRequiredReserve,
  bankWithdrawableCapital,
} from './bank';

const rules = (minCapitalOboles: number, reserveRatioBps: number) => ({
  minCapitalOboles,
  reserveRatioBps,
});

describe('réserve exigée d’une banque (#726)', () => {
  it('exemples : le capital minimal sans dépôt, la part des dépôts arrondie à l’obole supérieure au-delà', () => {
    expect(bankRequiredReserve(0n, rules(20_000, 2_000))).toBe(20_000n);
    expect(bankRequiredReserve(0n, rules(0, 2_000))).toBe(0n);
    // 20 % de 100 001 oboles : 20 000,2, arrondi à 20 001, au-dessus du capital minimal.
    expect(bankRequiredReserve(100_001n, rules(20_000, 2_000))).toBe(20_001n);
    expect(bankRequiredReserve(100_000n, rules(20_000, 2_000))).toBe(20_000n);
    // Une obole de dépôt au plus petit ratio : une obole de réserve, jamais zéro.
    expect(bankRequiredReserve(1n, rules(0, 1))).toBe(1n);
    expect(bankRequiredReserve(1_000n, rules(0, 0))).toBe(0n);
    // Ratio total : tous les dépôts.
    expect(bankRequiredReserve(12_345n, rules(0, 10_000))).toBe(12_345n);
  });

  it('refuse des dépôts négatifs ou des règles hors des entiers admis', () => {
    expect(() => bankRequiredReserve(-1n, rules(0, 0))).toThrow(RangeError);
    expect(() => bankRequiredReserve(0n, rules(-1, 0))).toThrow(RangeError);
    expect(() => bankRequiredReserve(0n, rules(0.5, 0))).toThrow(RangeError);
    expect(() => bankRequiredReserve(0n, rules(0, 10_001))).toThrow(RangeError);
    expect(() => bankRequiredReserve(0n, rules(0, -1))).toThrow(RangeError);
  });

  it('propriété : le plus petit montant qui couvre à la fois le capital minimal et la part des dépôts, croissant', () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 0n, max: 10n ** 15n }),
        fc.integer({ min: 0, max: 1e12 }),
        fc.integer({ min: 0, max: 10_000 }),
        (deposits, min, ratio) => {
          const reserve = bankRequiredReserve(deposits, rules(min, ratio));
          const product = deposits * BigInt(ratio);
          expect(reserve >= BigInt(min)).toBe(true);
          expect(reserve * 10_000n >= product).toBe(true);
          // Minimal : une obole de moins manque au plancher ou à la part des dépôts.
          expect(reserve - 1n < BigInt(min) || (reserve - 1n) * 10_000n < product).toBe(true);
          expect(bankRequiredReserve(deposits + 1n, rules(min, ratio)) >= reserve).toBe(true);
          if (ratio < 10_000)
            expect(bankRequiredReserve(deposits, rules(min, ratio + 1)) >= reserve).toBe(true);
          if (ratio === 10_000) expect(reserve >= deposits).toBe(true);
        },
      ),
    );
  });
});

describe('capital retirable d’un coffre (#726)', () => {
  it('exemples : l’excédent sur la réserve ; rien à la réserve, en dessous, ou d’un coffre vide', () => {
    expect(bankWithdrawableCapital(25_000n, 20_000n)).toBe(5_000n);
    expect(bankWithdrawableCapital(20_000n, 20_000n)).toBe(0n);
    expect(bankWithdrawableCapital(15_000n, 20_000n)).toBe(0n);
    expect(bankWithdrawableCapital(0n, 0n)).toBe(0n);
    expect(bankWithdrawableCapital(7n, 0n)).toBe(7n);
    expect(() => bankWithdrawableCapital(-1n, 0n)).toThrow(RangeError);
    expect(() => bankWithdrawableCapital(0n, -1n)).toThrow(RangeError);
  });

  it('propriété : un retrait du retirable laisse le coffre à la réserve au moins, et ne vide jamais en dessous', () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 0n, max: 10n ** 15n }),
        fc.bigInt({ min: 0n, max: 10n ** 15n }),
        (vault, reserve) => {
          const free = bankWithdrawableCapital(vault, reserve);
          expect(free >= 0n && free <= vault).toBe(true);
          // Conservation : ce qui reste et ce qui sort font le coffre.
          const left = vault - free;
          expect(left + free).toBe(vault);
          expect(left >= reserve || free === 0n).toBe(true);
          // Une obole de plus passerait sous la réserve.
          if (vault > reserve) expect(left).toBe(reserve);
        },
      ),
    );
  });
});

describe('capital retirable borné aux fonds propres (#1402)', () => {
  const sheet = (vault: bigint, reserve: bigint, loans: bigint, deposits: bigint) => ({
    vault,
    reserve,
    loans,
    deposits,
  });

  it('exemples : la réserve sans dépôt, les fonds propres dès qu’ils sont plus courts, rien à fonds propres nuls', () => {
    // Sans dépôt ni prêt : la réserve seule borne, comme avant #1402.
    expect(bankFreeCapital(sheet(2_300n, 1_500n, 0n, 0n))).toEqual({
      amount: 800n,
      bound: 'reserve',
    });
    // 3 000 de capital, 10 001 déposés, réserve 2 001 : 11 000 au-dessus de la réserve, mais 3 000 de fonds propres.
    expect(bankFreeCapital(sheet(13_001n, 2_001n, 0n, 10_001n))).toEqual({
      amount: 3_000n,
      bound: 'equity',
    });
    // Le principal prêté compte : 4 000 prêtés des dépôts, le coffre en garde 9 001, toujours 3 000 de fonds propres.
    expect(bankFreeCapital(sheet(9_001n, 2_001n, 4_000n, 10_001n)).amount).toBe(3_000n);
    // Fonds propres nuls : plus rien ne sort, même loin au-dessus de la réserve.
    expect(bankFreeCapital(sheet(10_000n, 2_000n, 0n, 10_000n))).toEqual({
      amount: 0n,
      bound: 'equity',
    });
    // Négatifs (intérêts crédités, prêt saisi sans valeur) : rien, jamais un montant négatif.
    expect(bankFreeCapital(sheet(10_000n, 0n, 0n, 10_001n))).toEqual({
      amount: 0n,
      bound: 'equity',
    });
    // À égalité, la réserve est la borne dite.
    expect(bankFreeCapital(sheet(5_000n, 2_000n, 0n, 2_000n))).toEqual({
      amount: 3_000n,
      bound: 'reserve',
    });
    // Coffre vide sans rien devoir : rien.
    expect(bankFreeCapital(sheet(0n, 0n, 0n, 0n))).toEqual({ amount: 0n, bound: 'reserve' });
    expect(bankEquity({ vault: 1n, loans: 2n, deposits: 4n })).toBe(-1n);
    expect(() => bankEquity({ vault: 0n, loans: -1n, deposits: 0n })).toThrow(RangeError);
    expect(() => bankEquity({ vault: 0n, loans: 0n, deposits: -1n })).toThrow(RangeError);
    expect(() => bankFreeCapital(sheet(-1n, 0n, 0n, 0n))).toThrow(RangeError);
  });

  it('propriété : un retrait du retirable laisse le coffre à la réserve et des fonds propres jamais négatifs', () => {
    const amount = fc.bigInt({ min: 0n, max: 10n ** 15n });
    fc.assert(
      fc.property(amount, amount, amount, amount, (vault, reserve, loans, deposits) => {
        const { amount: free, bound } = bankFreeCapital(sheet(vault, reserve, loans, deposits));
        const equity = bankEquity({ vault, loans, deposits });
        expect(free >= 0n && free <= vault).toBe(true);
        expect(free <= bankWithdrawableCapital(vault, reserve)).toBe(true);
        // Conservation : ce qui sort quitte le coffre et les fonds propres d'autant, les dépôts n'en perdent rien.
        const left = bankEquity({ vault: vault - free, loans, deposits });
        expect(left).toBe(equity - free);
        expect(left >= 0n || free === 0n).toBe(true);
        expect(vault - free >= reserve || free === 0n).toBe(true);
        // Le plus grand : une obole de plus passe sous la réserve ou sous des fonds propres nuls.
        if (free < vault) expect(vault - free - 1n < reserve || equity - free - 1n < 0n).toBe(true);
        // La borne dite est celle qui retient.
        if (bound === 'equity') expect(equity < bankWithdrawableCapital(vault, reserve)).toBe(true);
        else expect(free).toBe(bankWithdrawableCapital(vault, reserve));
      }),
    );
  });

  it('propriété : une dette de plus ne libère rien ; un dépôt versé au coffre ne libère jamais que les fonds propres', () => {
    const amount = fc.bigInt({ min: 0n, max: 10n ** 12n });
    fc.assert(
      fc.property(
        amount,
        amount,
        amount,
        amount,
        amount,
        (vault, reserve, loans, deposits, more) => {
          const before = bankFreeCapital(sheet(vault, reserve, loans, deposits)).amount;
          // Une créance de plus sans monnaie (intérêt crédité) : jamais plus de capital libre.
          expect(
            bankFreeCapital(sheet(vault, reserve, loans, deposits + more)).amount <= before,
          ).toBe(true);
          // Un dépôt versé au coffre, monnaie et dette d'autant : à réserve égale, plus de coffre au-dessus d'elle, mais
          // les mêmes fonds propres, que le capital libre ne dépasse jamais.
          const equity = bankEquity({ vault, loans, deposits });
          const after = bankFreeCapital(
            sheet(vault + more, reserve, loans, deposits + more),
          ).amount;
          expect(after >= before).toBe(true);
          expect(after <= (equity > 0n ? equity : 0n)).toBe(true);
        },
      ),
    );
  });
});

describe('intérêt du jour d’un dépôt (#727)', () => {
  it('exemples : arrondi à l’obole inférieure, rien d’un solde nul, d’un taux nul ou d’un petit dépôt', () => {
    // 5 % l'an sur 73 000 oboles : 73 000 × 500 ÷ 3 650 000 = 10 oboles juste.
    expect(bankDepositInterest(73_000n, 500)).toBe(10n);
    // Une obole de moins : 9,99…, arrondi à 9.
    expect(bankDepositInterest(72_999n, 500)).toBe(9n);
    expect(bankDepositInterest(7_299n, 500)).toBe(0n);
    expect(bankDepositInterest(7_300n, 500)).toBe(1n);
    expect(bankDepositInterest(0n, 1_000_000)).toBe(0n);
    expect(bankDepositInterest(10n ** 12n, 0)).toBe(0n);
    // Rogné aux entiers sûrs : le solde n'en sort jamais.
    const max = BigInt(Number.MAX_SAFE_INTEGER);
    expect(bankDepositInterest(max, 1_000_000)).toBe(0n);
    expect(bankDepositInterest(max - 5n, 1_000_000)).toBe(5n);
  });

  it('refuse un solde ou un taux hors des entiers admis', () => {
    expect(() => bankDepositInterest(-1n, 0)).toThrow(RangeError);
    expect(() => bankDepositInterest(BigInt(Number.MAX_SAFE_INTEGER) + 1n, 0)).toThrow(RangeError);
    expect(() => bankDepositInterest(1n, -1)).toThrow(RangeError);
    expect(() => bankDepositInterest(1n, 1_000_001)).toThrow(RangeError);
    expect(() => bankDepositInterest(1n, 1.5)).toThrow(RangeError);
  });

  it('propriété : le plus grand entier sous le produit exact, croissant avec le solde et le taux', () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 0n, max: 10n ** 15n }),
        fc.integer({ min: 0, max: 100_000 }),
        (balance, rate) => {
          const interest = bankDepositInterest(balance, rate);
          const exact = balance * BigInt(rate);
          expect(interest >= 0n).toBe(true);
          expect(interest * 3_650_000n <= exact).toBe(true);
          expect((interest + 1n) * 3_650_000n > exact).toBe(true);
          expect(bankDepositInterest(balance + 1n, rate) >= interest).toBe(true);
          expect(bankDepositInterest(balance, rate + 1) >= interest).toBe(true);
        },
      ),
    );
  });

  it('propriété : jour après jour, l’intérêt se compose et ne dépasse jamais l’intérêt composé exact', () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 0n, max: 10n ** 12n }),
        fc.integer({ min: 0, max: 100_000 }),
        fc.integer({ min: 1, max: 60 }),
        (start, rate, days) => {
          let balance = start;
          let simple = 0n;
          for (let day = 0; day < days; day += 1) {
            const interest = bankDepositInterest(balance, rate);
            // Chaque jour rapporte au moins l'intérêt du solde de départ : les intérêts passés en rapportent.
            expect(interest >= bankDepositInterest(start, rate)).toBe(true);
            simple += bankDepositInterest(start, rate);
            balance += interest;
          }
          expect(balance - start >= simple).toBe(true);
          // Majoré par le composé exact : (1 + r)^jours, en rationnels.
          const [num, den] = [3_650_000n + BigInt(rate), 3_650_000n];
          expect(balance * den ** BigInt(days) <= start * num ** BigInt(days)).toBe(true);
        },
      ),
    );
  });
});
