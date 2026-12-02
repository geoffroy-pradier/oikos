import { voyageLoss } from '@oikos/sim';
import { describe, expect, it } from 'vitest';
import { voyageLossSeed } from './voyage-arrivals';

const WORLD = 'graine-du-monde-de-test';
const RANKS = Array.from({ length: 64 }, (_, i) => i + 1);

describe('graine du tirage de perte d’un voyage (#1107)', () => {
  it('valeur de référence, figée : HMAC-SHA-256 du rang, de clé la graine du monde', () => {
    expect(voyageLossSeed(WORLD, 1)).toBe(
      '0ee165b15073eed94d9603a5027d601aec4a2bbc88f58b397a9b9951bb588e89',
    );
    expect(voyageLossSeed(WORLD, 7)).toBe(
      '7daae52c45ac16bd65c50c6cddbc56721b5a6c50849abeae84ae36cb746fd515',
    );
  });

  it('rejouable : même monde, même rang, même graine ; une graine par rang', () => {
    expect(RANKS.map((rank) => voyageLossSeed(WORLD, rank))).toEqual(
      RANKS.map((rank) => voyageLossSeed(WORLD, rank)),
    );
    expect(new Set(RANKS.map((rank) => voyageLossSeed(WORLD, rank))).size).toBe(RANKS.length);
  });

  it('la graine du monde compte, et ne paraît pas : le même rang dans un autre monde tire autrement', () => {
    const outcomes = (worldSeed: string) =>
      RANKS.map((rank) =>
        voyageLoss({ drawSeed: voyageLossSeed(worldSeed, rank), riskBps: 5_000 }),
      );
    expect(outcomes(WORLD)).not.toEqual(outcomes(`${WORLD}-autre`));
    for (const rank of RANKS) expect(voyageLossSeed(WORLD, rank)).not.toContain(WORLD);
  });

  it('refuse un monde sans graine et un rang qui n’est pas un entier dès 1', () => {
    expect(() => voyageLossSeed('', 1)).toThrow(RangeError);
    for (const rank of [0, -1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1])
      expect(() => voyageLossSeed(WORLD, rank)).toThrow(RangeError);
  });
});
