import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  dailyCloseAt,
  gameDayAt,
  gameDayDate,
  isDailyClose,
  isSeasonSwitch,
  localTime,
  nextDailyClose,
  seasonIndexAt,
  tickIndexAt,
  tickStart,
  type ClockSettings,
  type DayClock,
} from './clock';

const PARIS: ClockSettings = {
  tickMinutes: 10,
  dailyCloseHour: 4,
  timezone: 'Europe/Paris',
  seasonDays: 7,
};
const at = (iso: string) => tickIndexAt(new Date(iso), PARIS.tickMinutes);
/**
 * `isDailyClose` sur l'horloge de Paris, retenu par tick. Les parcours d'une année (52 560 ticks, chacun lit
 * l'heure locale par `Intl`) se recouvrent d'un test à l'autre : chaque tick n'est calculé qu'une fois pour
 * tout le fichier. Mesure : quatre parcours de l'année à 0,3 à 0,6 s chacun seul, jusqu'à 3,5 s sous charge
 * (suites des trois paquets en parallèle, huit boucles occupant les 4 cœurs) ; un seul parcours reste à payer.
 */
const parisCloses = new Map<number, boolean>();
const isParisClose = (index: number) => {
  let close = parisCloses.get(index);
  if (close === undefined) {
    close = isDailyClose(index, PARIS);
    parisCloses.set(index, close);
  }
  return close;
};
/** Ticks de clôture trouvés sur une plage, rendus en heure UTC. */
const closesBetween = (fromIso: string, toIso: string, clock = PARIS) => {
  const found: string[] = [];
  const indexAt = (iso: string) => tickIndexAt(new Date(iso), clock.tickMinutes);
  for (let index = indexAt(fromIso); index < indexAt(toIso); index++) {
    const close = clock === PARIS ? isParisClose(index) : isDailyClose(index, clock);
    if (close) found.push(tickStart(index, clock.tickMinutes).toISOString());
  }
  return found;
};

/** Nombre de clôtures entre deux ticks (borne basse comprise, borne haute exclue). */
const closesBetweenIndexes = (from: number, to: number) => {
  let count = 0;
  for (let index = from; index < to; index++) if (isParisClose(index)) count += 1;
  return count;
};

describe('ticks', () => {
  it('un instant appartient au tick qui commence à ou avant lui, et les ticks se suivent sans trou', () => {
    fc.assert(
      fc.property(
        fc.date({ min: new Date('2020-01-01'), max: new Date('2040-01-01'), noInvalidDate: true }),
        (instant) => {
          const index = tickIndexAt(instant, 10);
          expect(tickStart(index, 10).getTime()).toBeLessThanOrEqual(instant.getTime());
          expect(tickStart(index + 1, 10).getTime()).toBeGreaterThan(instant.getTime());
          expect(tickStart(index + 1, 10).getTime() - tickStart(index, 10).getTime()).toBe(600_000);
        },
      ),
    );
  });

  it('144 ticks de 10 minutes par jour', () => {
    expect(at('2026-11-14T00:00:00Z') - at('2026-11-13T00:00:00Z')).toBe(144);
  });
});

describe('clôture quotidienne à 04 h 00, heure de Paris', () => {
  it('tombe à 03 h 00 UTC en hiver et à 02 h 00 UTC en été', () => {
    expect(closesBetween('2026-01-15T00:00:00Z', '2026-01-16T00:00:00Z')).toEqual([
      '2026-01-15T03:00:00.000Z',
    ]);
    expect(closesBetween('2026-07-15T00:00:00Z', '2026-07-16T00:00:00Z')).toEqual([
      '2026-07-15T02:00:00.000Z',
    ]);
  });

  it('exactement une clôture par jour, y compris les jours de changement d’heure', () => {
    // 29 mars 2026 : passage à l'heure d'été. 25 octobre 2026 : retour à l'heure d'hiver.
    expect(closesBetween('2026-03-28T12:00:00Z', '2026-03-30T12:00:00Z')).toEqual([
      '2026-03-29T02:00:00.000Z',
      '2026-03-30T02:00:00.000Z',
    ]);
    expect(closesBetween('2026-10-24T12:00:00Z', '2026-10-26T12:00:00Z')).toEqual([
      '2026-10-25T03:00:00.000Z',
      '2026-10-26T03:00:00.000Z',
    ]);
    expect(closesBetween('2026-01-01T00:00:00Z', '2027-01-01T00:00:00Z')).toHaveLength(365);
  });

  it('lit l’heure locale avec l’heure d’été', () => {
    expect(localTime(new Date('2026-07-15T02:00:00Z'), 'Europe/Paris')).toMatchObject({
      hour: 4,
      minute: 0,
      day: 15,
      month: 7,
    });
    expect(localTime(new Date('2026-01-15T23:30:00Z'), 'Europe/Paris')).toMatchObject({
      hour: 0,
      minute: 30,
      day: 16,
    });
  });
});

describe('bascule de saison', () => {
  const switches = (fromIso: string, toIso: string) => {
    const found: string[] = [];
    for (let index = at(fromIso); index < at(toIso); index++) {
      if (isSeasonSwitch(index, PARIS)) found.push(tickStart(index, 10).toISOString());
    }
    return found;
  };

  it('a lieu le lundi, à la clôture, une fois par semaine', () => {
    // Novembre 2026 : les lundis sont les 2, 9, 16, 23 et 30.
    expect(switches('2026-11-01T00:00:00Z', '2026-12-01T00:00:00Z')).toEqual([
      '2026-11-02T03:00:00.000Z',
      '2026-11-09T03:00:00.000Z',
      '2026-11-16T03:00:00.000Z',
      '2026-11-23T03:00:00.000Z',
      '2026-11-30T03:00:00.000Z',
    ]);
  });

  it('la saison change à la clôture du lundi, pas à minuit', () => {
    const before = seasonIndexAt(at('2026-11-09T02:50:00Z'), PARIS);
    expect(seasonIndexAt(at('2026-11-08T23:30:00Z'), PARIS)).toBe(before);
    expect(seasonIndexAt(at('2026-11-09T03:00:00Z'), PARIS)).toBe(before + 1);
    expect(seasonIndexAt(at('2026-11-15T22:00:00Z'), PARIS)).toBe(before + 1);
  });

  it('suit la durée de saison de la configuration : avec 28 jours, une bascule toutes les 28 clôtures', () => {
    const clock = { ...PARIS, seasonDays: 28 };
    const found: number[] = [];
    for (let index = at('2026-01-01T00:00:00Z'); index < at('2027-01-01T00:00:00Z'); index++) {
      if (isSeasonSwitch(index, clock)) found.push(index);
    }
    expect(found).toHaveLength(13);
    const gaps = found
      .slice(1)
      .map((index, position) => closesBetweenIndexes(found[position] ?? 0, index));
    expect(new Set(gaps)).toEqual(new Set([28]));
  });

  it('avec une saison d’un jour, chaque clôture est une bascule', () => {
    const clock = { ...PARIS, seasonDays: 1 };
    const from = at('2026-11-01T00:00:00Z');
    for (let index = from; index < from + 144 * 3; index++) {
      expect(isSeasonSwitch(index, clock)).toBe(isDailyClose(index, clock));
    }
  });

  it('52 ou 53 bascules par an, jamais deux le même jour', () => {
    const year = switches('2026-01-01T00:00:00Z', '2027-01-01T00:00:00Z');
    expect(year).toHaveLength(52);
    expect(new Set(year.map((iso) => iso.slice(0, 10))).size).toBe(year.length);
  });
});

/** Premier tick qui commence à l'instant donné ou après. */
const firstTickFrom = (instant: Date, tickMinutes: number) =>
  tickIndexAt(new Date(instant.getTime() - 1), tickMinutes) + 1;

describe('prochaine clôture quotidienne', () => {
  it('est la clôture du jour avant 04 h 00 locales, celle du lendemain ensuite', () => {
    // Hiver : 04 h 00 à Paris = 03 h 00 UTC.
    expect(nextDailyClose(new Date('2026-01-15T02:59:59Z'), PARIS).toISOString()).toBe(
      '2026-01-15T03:00:00.000Z',
    );
    expect(nextDailyClose(new Date('2026-01-15T12:00:00Z'), PARIS).toISOString()).toBe(
      '2026-01-16T03:00:00.000Z',
    );
  });

  it('est strictement après l’instant donné, même à la seconde de la clôture', () => {
    expect(nextDailyClose(new Date('2026-01-15T03:00:00Z'), PARIS).toISOString()).toBe(
      '2026-01-16T03:00:00.000Z',
    );
    expect(nextDailyClose(new Date('2026-01-15T03:04:00Z'), PARIS).toISOString()).toBe(
      '2026-01-16T03:00:00.000Z',
    );
  });

  it('suit le passage à l’heure d’été : 02 h 00 UTC le lendemain du changement', () => {
    expect(nextDailyClose(new Date('2026-03-28T12:00:00Z'), PARIS).toISOString()).toBe(
      '2026-03-29T02:00:00.000Z',
    );
  });

  // #123 : la programmation vise l'instant que la clôture elle-même calcule (`dailyCloseAt`), même là où
  // l'ancien calcul par ticks divergeait.
  it.each([
    [
      'heure de clôture sautée par l’heure d’été',
      { ...PARIS, dailyCloseHour: 2 },
      '2026-03-28T12:00:00Z',
    ],
    [
      'fuseau à la demi-heure, tick d’une heure',
      { dailyCloseHour: 4, timezone: 'Asia/Kolkata', tickMinutes: 60, seasonDays: 7 },
      '2026-11-14T12:00:00Z',
    ],
    [
      'fuseau au quart d’heure, tick d’une heure',
      { dailyCloseHour: 4, timezone: 'Asia/Kathmandu', tickMinutes: 60, seasonDays: 7 },
      '2026-11-14T12:00:00Z',
    ],
  ])('%s : même instant que la clôture du jour suivant', (_name, clock, at) => {
    const after = new Date(at);
    const close = nextDailyClose(after, clock);
    expect(close.toISOString()).toBe(
      dailyCloseAt(gameDayAt(after, clock) + 1, clock).toISOString(),
    );
    // Le premier tick qui commence à cet instant ou après porte le drapeau de clôture, pas celui d'avant.
    const first = firstTickFrom(close, clock.tickMinutes);
    expect(isDailyClose(first, clock)).toBe(true);
    expect(isDailyClose(first - 1, clock)).toBe(false);
    expect(isDailyClose(first + 1, clock)).toBe(false);
  });

  it.each(['Asia/Kolkata', 'Asia/Kathmandu', 'Australia/Lord_Howe', 'America/St_Johns'])(
    '%s, tick d’une heure : une bascule de saison par semaine, le lundi (#123)',
    (timezone) => {
      const clock = { dailyCloseHour: 4, timezone, tickMinutes: 60, seasonDays: 7 };
      const from = tickIndexAt(new Date('2026-11-01T00:00:00Z'), 60);
      const switches: number[] = [];
      for (let index = from; index < from + 28 * 24; index++)
        if (isSeasonSwitch(index, clock)) switches.push(index);
      expect(switches).toHaveLength(4);
      for (const index of switches)
        expect(new Date(gameDayDate(gameDayAt(tickStart(index, 60), clock))).getUTCDay()).toBe(1);
    },
  );

  it('l’heure de clôture de la version en vigueur fait foi : changer d’heure déplace l’échéance', () => {
    const after = new Date('2026-01-15T12:00:00Z');
    expect(nextDailyClose(after, PARIS).toISOString()).toBe('2026-01-16T03:00:00.000Z');
    expect(nextDailyClose(after, { ...PARIS, dailyCloseHour: 6 }).toISOString()).toBe(
      '2026-01-16T05:00:00.000Z',
    );
  });

  it('propriété : toujours un tick de clôture, dans le futur, à moins de 25 heures', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 4_000_000_000_000 }), (ms) => {
        const close = nextDailyClose(new Date(ms), PARIS);
        expect(close.getTime()).toBeGreaterThan(ms);
        expect(close.getTime() - ms).toBeLessThanOrEqual(
          25 * 3_600_000 + PARIS.tickMinutes * 60_000,
        );
        expect(isDailyClose(firstTickFrom(close, PARIS.tickMinutes), PARIS)).toBe(true);
      }),
    );
  });
});

describe('jour de jeu et instant de clôture', () => {
  const day = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / 86_400_000;
  const closeOf = (iso: string, clock: DayClock = PARIS) =>
    dailyCloseAt(day(iso), clock).toISOString();

  it('le jour de jeu commence à la clôture : avant 04 h 00 à Paris, c’est encore la veille', () => {
    expect(gameDayAt(new Date('2026-11-14T02:59:59.999Z'), PARIS)).toBe(day('2026-11-13'));
    expect(gameDayAt(new Date('2026-11-14T03:00:00Z'), PARIS)).toBe(day('2026-11-14'));
    expect(gameDayAt(new Date('2026-11-14T23:30:00Z'), PARIS)).toBe(day('2026-11-14'));
    // En été, 04 h 00 à Paris est 02 h 00 UTC.
    expect(gameDayAt(new Date('2026-07-15T01:59:59Z'), PARIS)).toBe(day('2026-07-14'));
    expect(gameDayAt(new Date('2026-07-15T02:00:00Z'), PARIS)).toBe(day('2026-07-15'));
  });

  it('la date d’un jour de jeu est le jour civil local de la clôture qui l’ouvre, quel que soit le fuseau', () => {
    expect(gameDayDate(day('2026-11-14')).toISOString()).toBe('2026-11-14T00:00:00.000Z');
    // Cent tirages, à partir du 1er janvier 2000 : un jour civil qu'un fuseau a sauté n'a pas de
    // clôture à lui (Kiritimati n'a pas eu de 31 décembre 1994 en changeant de côté de la ligne de date).
    fc.assert(
      fc.property(
        fc.integer({ min: day('2000-01-01'), max: day('2100-01-01') }),
        fc.integer({ min: 0, max: 23 }),
        fc.constantFrom('Europe/Paris', 'Pacific/Kiritimati', 'America/Los_Angeles', 'UTC'),
        (gameDay, dailyCloseHour, timezone) => {
          const opening = localTime(dailyCloseAt(gameDay, { dailyCloseHour, timezone }), timezone);
          const civil = Date.UTC(opening.year, opening.month - 1, opening.day);
          expect(gameDayDate(gameDay).getTime()).toBe(civil);
        },
      ),
    );
  });

  it('la clôture d’un jour est celle que porte le tick de clôture, hiver, été et changements d’heure', () => {
    expect(closeOf('2026-01-15')).toBe('2026-01-15T03:00:00.000Z');
    expect(closeOf('2026-07-15')).toBe('2026-07-15T02:00:00.000Z');
    expect(closeOf('2026-03-29')).toBe('2026-03-29T02:00:00.000Z');
    expect(closeOf('2026-10-25')).toBe('2026-10-25T03:00:00.000Z');
    const year = Array.from({ length: 365 }, (_, offset) =>
      dailyCloseAt(day('2026-01-01') + offset, PARIS).toISOString(),
    );
    expect(year).toEqual(closesBetween('2026-01-01T00:00:00Z', '2027-01-01T00:00:00Z'));
  });

  it('heure de clôture sautée ou répétée par le changement d’heure : une clôture ce jour-là quand même', () => {
    const two = { ...PARIS, dailyCloseHour: 2 };
    // 29 mars 2026 : 02 h 00 n'existe pas à Paris (01 h 00 UTC : 02 h 00 devient 03 h 00).
    expect(closeOf('2026-03-29', two)).toBe('2026-03-29T01:00:00.000Z');
    // Le drapeau de tick suit la même clôture (#123) : le tick de 01 h 00 UTC la porte.
    expect(closesBetween('2026-03-29T00:00:00Z', '2026-03-30T00:00:00Z', two)).toEqual([
      '2026-03-29T01:00:00.000Z',
    ]);
    // 25 octobre 2026 : 02 h 00 a lieu deux fois (00 h 00 et 01 h 00 UTC) ; la première ouvre le jour.
    expect(closeOf('2026-10-25', two)).toBe('2026-10-25T00:00:00.000Z');
    // Aux bords de la carte : UTC+14, UTC−11, et un fuseau décalé de trois quarts d'heure.
    expect(closeOf('2026-11-14', { dailyCloseHour: 0, timezone: 'Pacific/Kiritimati' })).toBe(
      '2026-11-13T10:00:00.000Z',
    );
    expect(closeOf('2026-11-14', { dailyCloseHour: 23, timezone: 'Pacific/Pago_Pago' })).toBe(
      '2026-11-15T10:00:00.000Z',
    );
    expect(closeOf('2026-11-14', { dailyCloseHour: 4, timezone: 'Asia/Kathmandu' })).toBe(
      '2026-11-13T22:15:00.000Z',
    );
  });

  it('saut d’heure de plus d’une heure : le premier tick du jour porte la clôture (#213)', () => {
    // Antarctica/Casey, 18 octobre 2009 : 02 h 00 locales deviennent 05 h 00 (18 h 00 UTC, la veille).
    const casey = { ...PARIS, dailyCloseHour: 3, timezone: 'Antarctica/Casey' };
    expect(closeOf('2009-10-18', casey)).toBe('2009-10-17T18:00:00.000Z');
    expect(closesBetween('2009-10-17T00:00:00Z', '2009-10-19T00:00:00Z', casey)).toEqual([
      '2009-10-17T18:00:00.000Z',
      '2009-10-18T16:00:00.000Z',
    ]);
    // Pacific/Apia, 30 décembre 2011 sauté : 23 h 59 le 29, puis minuit le 31 (10 h 00 UTC). Le jour de
    // jeu du 30 s'ouvre à cet instant, celui du 31 à 04 h 00 locales.
    const apia = { ...PARIS, dailyCloseHour: 4, timezone: 'Pacific/Apia' };
    expect(closeOf('2011-12-30', apia)).toBe('2011-12-30T10:00:00.000Z');
    expect(closesBetween('2011-12-30T00:00:00Z', '2011-12-31T00:00:00Z', apia)).toEqual([
      '2011-12-30T10:00:00.000Z',
      '2011-12-30T14:00:00.000Z',
    ]);
  });

  it('retour à l’heure d’hiver qui franchit l’heure de clôture : le jour recule sans clôture de plus (#1111)', () => {
    // Pacific/Chatham, 5 avril 2026 : 03 h 45 locales (+13 h 45) redeviennent 02 h 45 (+12 h 45) à 14 h 00 UTC, la veille.
    const chatham = { ...PARIS, dailyCloseHour: 3, timezone: 'Pacific/Chatham' };
    const repeated = new Date('2026-04-04T14:05:00Z');
    expect(gameDayAt(repeated, chatham)).toBe(gameDayAt(new Date('2026-04-04T13:05:00Z'), chatham));
    expect(closesBetween('2026-04-04T00:00:00Z', '2026-04-06T00:00:00Z', chatham)).toEqual([
      '2026-04-04T13:20:00.000Z',
      '2026-04-05T14:20:00.000Z',
    ]);
    // Ticks d'une heure : celui de 14 h 00 UTC est déjà revenu à la veille ; celui de 15 h 00, premier du jour, porte
    // la clôture.
    expect(
      closesBetween('2026-04-04T00:00:00Z', '2026-04-06T00:00:00Z', {
        ...chatham,
        tickMinutes: 60,
      }),
    ).toEqual(['2026-04-04T15:00:00.000Z', '2026-04-05T15:00:00.000Z']);
    // Programmée pendant la répétition, l'échéance est la clôture suivante, pas celle déjà jouée.
    expect(nextDailyClose(repeated, chatham).toISOString()).toBe('2026-04-05T14:15:00.000Z');
    // Antarctica/Troll, 25 octobre 2026 : 03 h 00 locales (+2 h) redeviennent 01 h 00 (UTC) à 01 h 00 UTC.
    const troll = { ...PARIS, dailyCloseHour: 2, timezone: 'Antarctica/Troll' };
    expect(closesBetween('2026-10-24T12:00:00Z', '2026-10-26T12:00:00Z', troll)).toEqual([
      '2026-10-25T00:00:00.000Z',
      '2026-10-26T02:00:00.000Z',
    ]);
  });

  it('propriété : une clôture par jour de jeu, jours consécutifs, au premier tick de son jour, retours d’heure compris', () => {
    // Changements d'heure de 2026, chacun avec l'heure de clôture qu'il touche : chaque tranche de 48 heures tirée en
    // contient un ; l'heure de clôture est celle-là une fois sur deux. Tranches de 30 heures, qui couvrent le jour
    // touché et ses deux voisins : la tranche d'une minute coûte 1 800 lectures de l'heure locale.
    const transitions = fc.constantFrom<[string, string, number]>(
      ['Pacific/Chatham', '2026-04-04T14:00:00Z', 3],
      ['Pacific/Chatham', '2026-09-26T14:00:00Z', 3],
      ['Antarctica/Troll', '2026-03-29T01:00:00Z', 2],
      ['Antarctica/Troll', '2026-10-25T01:00:00Z', 2],
      ['Europe/Paris', '2026-10-25T01:00:00Z', 2],
      ['Australia/Lord_Howe', '2026-04-04T15:00:00Z', 1],
    );
    fc.assert(
      fc.property(
        transitions,
        fc.option(fc.integer({ min: 0, max: 23 }), { freq: 2 }),
        // Tranche commencée au moins 3 heures avant le changement, finie au moins 3 heures après : ni son début ni sa
        // fin ne tombent dans une heure répétée.
        fc.integer({ min: 3, max: 27 }),
        ([zone, transition, touched], hour, hoursBefore) => {
          const from = new Date(new Date(transition).getTime() - hoursBefore * 3_600_000);
          // Les douze diviseurs de 60, de la minute à l'heure, chacun sur la même tranche.
          for (const tickMinutes of [1, 2, 3, 4, 5, 6, 10, 12, 15, 20, 30, 60]) {
            const clock = {
              ...PARIS,
              timezone: zone,
              dailyCloseHour: hour ?? touched,
              tickMinutes,
            };
            const dayOf = (index: number) => gameDayAt(tickStart(index, tickMinutes), clock);
            const first = tickIndexAt(from, tickMinutes);
            const last = first + (30 * 60) / tickMinutes;
            const closed: number[] = [];
            for (let index = first; index < last; index++) {
              if (!isDailyClose(index, clock)) continue;
              const day = dayOf(index);
              // Au plus tôt à l'instant de la clôture, et le premier tick de ce jour depuis cet instant.
              const since = Math.ceil(dailyCloseAt(day, clock).getTime() / (tickMinutes * 60_000));
              expect(index).toBeGreaterThanOrEqual(since);
              for (let earlier = since; earlier < index; earlier++)
                expect(dayOf(earlier)).toBeLessThan(day);
              closed.push(day);
            }
            // Chaque jour ouvert dans la tranche a sa clôture, une seule, dans l'ordre : ni trou ni doublon.
            const expected: number[] = [];
            for (let day = dayOf(first - 1) + 1; day <= dayOf(last - 1); day++) expected.push(day);
            expect(closed).toEqual(expected);
          }
        },
      ),
      { numRuns: 25 },
    );
    // Sous la charge des suites lancées ensemble, le parcours peut dépasser le délai par défaut de 5 secondes.
  }, 30_000);

  it('propriété : la clôture est le premier instant de son jour de jeu, et les clôtures se suivent à un jour près', () => {
    const timezone = fc.constantFrom(
      'Europe/Paris',
      'UTC',
      'Asia/Kathmandu',
      'Australia/Lord_Howe',
      'America/St_Johns',
      'Pacific/Kiritimati',
      'Pacific/Pago_Pago',
    );
    fc.assert(
      fc.property(
        fc.integer({ min: day('2020-01-01'), max: day('2040-01-01') }),
        fc.integer({ min: 0, max: 23 }),
        timezone,
        (gameDay, dailyCloseHour, zone) => {
          const clock = { dailyCloseHour, timezone: zone };
          const close = dailyCloseAt(gameDay, clock).getTime();
          expect(gameDayAt(new Date(close), clock)).toBe(gameDay);
          expect(gameDayAt(new Date(close - 1), clock)).toBe(gameDay - 1);
          const gap = dailyCloseAt(gameDay + 1, clock).getTime() - close;
          // 23, 24 ou 25 heures : le changement d'heure déplace la clôture d'une heure au plus.
          expect(Math.abs(gap - 86_400_000)).toBeLessThanOrEqual(3_600_000);
        },
      ),
    );
  });

  it('refuse un jour de jeu qui n’est pas un entier', () => {
    expect(() => dailyCloseAt(20_000.5, PARIS)).toThrow(RangeError);
    expect(() => dailyCloseAt(Number.NaN, PARIS)).toThrow(RangeError);
  });
});
