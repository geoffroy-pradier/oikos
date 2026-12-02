import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  completedYears,
  hasCompletedYears,
  isAdult,
  isYoungerDeclaration,
  type BirthMonth,
} from './age';
import { localTime } from './clock';

const birthArb = fc.record({
  year: fc.integer({ min: 1900, max: 2100 }),
  month: fc.integer({ min: 1, max: 12 }),
});
const daysIn = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();
/** Une date civile réelle : année, mois et un jour qui existe dans ce mois. */
const dateArb = fc
  .record({ year: fc.integer({ min: 1900, max: 2200 }), month: fc.integer({ min: 1, max: 12 }) })
  .chain(({ year, month }) =>
    fc.integer({ min: 1, max: daysIn(year, month) }).map((day) => ({ year, month, day })),
  );
/** Âge exact d'une personne née un jour donné, à une date : un an de plus au jour anniversaire, compris. */
const exactAge = (born: { year: number; month: number; day: number }, on: typeof born) =>
  on.year -
  born.year -
  (on.month < born.month || (on.month === born.month && on.day < born.day) ? 1 : 0);
/** Premier jour du mois qui suit le mois de naissance, `years` ans plus tard : le jour où l'âge est atteint. */
const birthdayOf = (birth: BirthMonth, years: number) =>
  birth.month === 12
    ? { year: birth.year + years + 1, month: 1, day: 1 }
    : { year: birth.year + years, month: birth.month + 1, day: 1 };

describe('âge déclaré (#750)', () => {
  it('exemples : né en mars 2008, majeur le 1er avril 2026, jour compris, pas le 31 mars', () => {
    const birth = { year: 2008, month: 3 };
    expect(isAdult(birth, { year: 2026, month: 3 }, 18)).toBe(false);
    expect(isAdult(birth, { year: 2026, month: 4 }, 18)).toBe(true);
    expect(completedYears(birth, { year: 2026, month: 3 })).toBe(17);
    expect(completedYears(birth, { year: 2026, month: 4 })).toBe(18);
    // Né en décembre : l'âge vient en janvier de l'année suivante.
    expect(hasCompletedYears({ year: 2010, month: 12 }, 15, { year: 2025, month: 12 })).toBe(false);
    expect(hasCompletedYears({ year: 2010, month: 12 }, 15, { year: 2026, month: 1 })).toBe(true);
    // Une naissance déclarée dans l'avenir n'a aucun âge.
    expect(completedYears({ year: 2030, month: 1 }, { year: 2026, month: 12 })).toBe(-4);
    expect(completedYears({ year: 2026, month: 12 }, { year: 2026, month: 12 })).toBe(-1);
    // Sans déclaration (compte d'avant #750), un compte n'est pas majeur.
    expect(isAdult(null, { year: 2200, month: 1 }, 18)).toBe(false);
  });

  it('propriété : jamais majeur un jour du mois de naissance, majeur dès le 1er du mois suivant', () => {
    fc.assert(
      fc.property(birthArb, fc.integer({ min: 0, max: 120 }), (birth, years) => {
        const day = birthdayOf(birth, years);
        const eve = { year: birth.year + years, month: birth.month };
        expect(hasCompletedYears(birth, years, eve)).toBe(false);
        expect(hasCompletedYears(birth, years, day)).toBe(true);
        expect(completedYears(birth, day)).toBe(years);
      }),
    );
  });

  it('propriété : l’âge retenu ne dépasse jamais l’âge réel, et n’a au plus qu’un an de retard', () => {
    fc.assert(
      fc.property(birthArb, dateArb, (birth, on) => {
        const ages = Array.from({ length: daysIn(birth.year, birth.month) }, (_, index) =>
          exactAge({ ...birth, day: index + 1 }, on),
        );
        const retained = completedYears(birth, on);
        expect(retained).toBeLessThanOrEqual(Math.min(...ages));
        expect(Math.max(...ages) - retained).toBeLessThanOrEqual(1);
        // Né le dernier jour du mois, on a l'âge retenu, sauf au mois anniversaire à partir de ce jour, où l'âge
        // réel le rattrape : un 29 février compte aussi pour un né le 28 d'un février de 28 jours.
        expect(ages.at(-1)).toBe(
          on.month === birth.month && on.day >= ages.length ? retained + 1 : retained,
        );
      }),
    );
  });

  it('né en février d’une année de 28 jours, le 29 février d’une année bissextile compte (contre-exemple de fast-check)', () => {
    const birth = { year: 1900, month: 2 };
    const on = { year: 2060, month: 2, day: 29 };
    expect(completedYears(birth, on)).toBe(159);
    expect(exactAge({ ...birth, day: 28 }, on)).toBe(160);
  });

  it('propriété : l’âge ne décroît pas avec le temps, et la majorité ne se perd pas', () => {
    fc.assert(
      fc.property(birthArb, dateArb, dateArb, (birth, a, b) => {
        const [early, late] = a.year * 12 + a.month <= b.year * 12 + b.month ? [a, b] : [b, a];
        expect(completedYears(birth, early)).toBeLessThanOrEqual(completedYears(birth, late));
        if (isAdult(birth, early, 18)) expect(isAdult(birth, late, 18)).toBe(true);
      }),
    );
  });

  it('propriété : une déclaration plus jeune est une naissance plus tardive, jamais plus âgée', () => {
    fc.assert(
      fc.property(birthArb, birthArb, dateArb, (next, current, on) => {
        const younger = isYoungerDeclaration(next, current);
        expect(younger).toBe(
          next.year > current.year || (next.year === current.year && next.month > current.month),
        );
        if (younger)
          expect(completedYears(next, on)).toBeLessThanOrEqual(completedYears(current, on));
        expect(isYoungerDeclaration(current, current)).toBe(false);
      }),
    );
  });

  it('jour de l’anniversaire à l’heure de Paris : minuit local, pas minuit UTC', () => {
    const birth = { year: 2008, month: 3 };
    const at = (instant: string) =>
      isAdult(birth, localTime(new Date(instant), 'Europe/Paris'), 18);
    // Le 31 mars 2026 à 23 h 59 59 à Paris (heure d'été, UTC+2) : encore mineur.
    expect(at('2026-03-31T21:59:59Z')).toBe(false);
    // Minuit à Paris, le 1er avril, alors qu'il est encore le 31 mars en UTC : majeur.
    expect(at('2026-03-31T22:00:00Z')).toBe(true);
    // Né en décembre 2010 : 15 ans au 1er janvier 2026, minuit à Paris (heure d'hiver, UTC+1).
    const december = { year: 2010, month: 12 };
    const fifteen = (instant: string) =>
      hasCompletedYears(december, 15, localTime(new Date(instant), 'Europe/Paris'));
    expect(fifteen('2025-12-31T22:59:59Z')).toBe(false);
    expect(fifteen('2025-12-31T23:00:00Z')).toBe(true);
  });
});
