import { afterAll, beforeAll, expect, it } from 'vitest';
import { sql } from 'kysely';
import { benchFirstDay, openBench, treasuryOf } from './balance/city';
import {
  caravanLifts,
  caravanRange,
  STOCK_SETTLING_DAYS,
  yieldGainBps,
  type CaravanSpan,
} from './balance/event-bounds';
import { yieldTally } from './balance/events';
import {
  BASKET_DRIFT_MAX_BPS,
  basketDriftBps,
  EXCUSED_SHARE_MAX_BPS,
  excusedByLoss,
  excusedShareBps,
  LOSS_GRACE_COVERAGE_BPS,
  VITAL_COVERAGE_BPS,
} from './balance/measures';
import { playWorld } from './balance/run';
import {
  CARRIERS,
  eventsConfig,
  linkedCities,
  MEASURED,
  SCENARIO,
  SCENARIOS,
  SLUGS,
  WARMUP,
  WINDOW,
} from './balance/world';

/*
 * Banc des événements du monde (#1310, docs/specs/05-economie.md 5.5) : le monde du banc des quatre cités (`balance-world.bench.ts`),
 * graine et jours compris, avec une bonne année et une caravane qui surviennent un jour sur quatre (`EVENTS_TRIAL`). Depuis #1188,
 * le calendrier du jeu, tiré sur le jour de jeu absolu, ne les place plus sur les jours du banc des quatre cités : celui-ci
 * les rejoue de bout en bout, par la planification et les effets du jeu (`balance/events.ts`), et borne ce qu'ils changent.
 * Il ne remplace pas le banc des quatre cités, dont les bornes ne bougent pas : il garde celles de la cohérence du monde.
 * Le banc de nuit à douze cités ne le joue pas.
 */
const bench = openBench({ config: eventsConfig });
beforeAll(() => bench.start());
afterAll(() => bench.stop());

/** Durée maximale du banc, en minutes : celle du banc des quatre cités. */
const MAX_MINUTES = SCENARIOS.four.maxMinutes;

it.skipIf(SCENARIO !== SCENARIOS.four)(
  'bonne année et caravane, 40 jours : rendement et demande des PNJ',
  { timeout: MAX_MINUTES * 60_000 },
  async () => {
    const run = await playWorld(bench);
    const { world, settlements, days, ledger, events, minutes } = run;
    // Le monde reste cohérent : le grand livre se rapproche des flux comptés, et le trésor de chaque cité de sa taxe de marché.
    expect(ledger.actual).toEqual(ledger.expected);
    expect(ledger.supply).toBe(ledger.mass);
    const treasuries = await treasuryOf(world);
    for (const { city } of settlements)
      expect(treasuries.get(city.cityId), `${city.slug} : trésor`).toBe(
        ledger.treasuries.get(city.cityId) ?? 0,
      );
    expect(minutes).toBeLessThan(MAX_MINUTES);

    // Événements planifiés par le banc, lus dans la base : ceux que la configuration du banc règle, et aucun autre.
    const first = benchFirstDay();
    const planned = await sql<{
      model: string;
      slug: string;
      good_id: string | null;
      start_day: number;
      end_day: number;
      magnitude_bps: number;
    }>`select e.model, c.slug, e.good_id, e.start_day, e.end_day, e.magnitude_bps
      from game.world_events e join game.cities c on c.id = e.city_id
      where e.world_id = ${world.worldId} order by e.start_day, e.model`.execute(world.db);
    expect(new Set(planned.rows.map((row) => row.model))).toEqual(
      new Set(['good_year', 'caravan']),
    );
    expect(events['good_year'], 'bonnes années planifiées').toBeGreaterThanOrEqual(2);
    expect(events['caravan'], 'caravanes planifiées').toBeGreaterThanOrEqual(2);
    const measuredDays = (row: { start_day: number; end_day: number }) =>
      row.end_day - first > WARMUP && row.start_day - first < WARMUP + MEASURED;

    // Bonne année (7.4) : le rendement des vergers des cités qui l'ont connue passe au-dessus de ce que leurs récoltes auraient
    // rendu sans elle, de moins que l'ampleur la plus forte de la configuration ; aucune cité ne gagne rien là où aucun événement
    // ne touche (ni les champs, sans sécheresse, ni une cité sans bonne année).
    const tally = yieldTally(world);
    const goodYears = planned.rows.filter((row) => row.model === 'good_year');
    const maxGainBps = Math.max(...goodYears.map((row) => row.magnitude_bps));
    const orchards = new Set<string>();
    for (const slug of SLUGS) {
      const gain = yieldGainBps(tally, slug, 'good_year');
      if (gain === null) continue;
      orchards.add(slug);
      const lived = goodYears.some((row) => row.slug === slug);
      if (lived) {
        expect(gain, `${slug} : gain de la bonne année`).toBeGreaterThan(0);
        expect(gain, `${slug} : gain de la bonne année`).toBeLessThanOrEqual(maxGainBps);
      } else expect(gain, `${slug} : rendement des vergers sans bonne année`).toBe(0);
      expect(yieldGainBps(tally, slug, 'drought') ?? 0, `${slug} : rendement des champs`).toBe(0);
    }
    expect(
      [...orchards].filter((slug) => goodYears.some((row) => row.slug === slug)).length,
      'cités à vergers qui ont connu une bonne année',
    ).toBeGreaterThanOrEqual(2);

    // Caravane (7.4) : les PNJ d'une cité achètent plus du bien demandé pendant la caravane qu'avant et après, d'au moins la
    // moitié de son ampleur, et d'au plus une fois et demie la demande relevée de la plus forte (`caravanRange`). Les dix premiers
    // jours mesurés, où les stocks des cités finissent de se garnir, ne comptent ni pour la caravane ni pour la base.
    const spans: CaravanSpan[] = planned.rows
      .filter((row) => row.model === 'caravan' && measuredDays(row) && row.good_id !== null)
      .map((row) => ({
        slug: row.slug,
        goodId: row.good_id ?? '',
        startDay: row.start_day - first,
        endDay: row.end_day - first,
        magnitudeBps: row.magnitude_bps,
      }));
    const lifts = caravanLifts(days.slice(STOCK_SETTLING_DAYS), spans);
    console.table(
      lifts
        .map((lift) => ({ ...lift, ...caravanRange(lift) }))
        .map((row) => ({
          ...row,
          eventMean: Math.round(row.eventMean * 10) / 10,
          baseMean: Math.round(row.baseMean * 10) / 10,
          floor: Math.round(row.floor * 10) / 10,
          cap: Math.round(row.cap * 10) / 10,
        })),
    );
    expect(
      lifts.length,
      'couples cité-bien sous caravane sur les jours mesurés',
    ).toBeGreaterThanOrEqual(2);
    for (const lift of lifts) {
      const { floor, cap } = caravanRange(lift);
      expect(lift.baseMean, `${lift.slug} : ${lift.goodId} acheté hors caravane`).toBeGreaterThan(
        0,
      );
      expect(
        lift.eventMean,
        `${lift.slug} : ${lift.goodId} acheté sous caravane`,
      ).toBeGreaterThanOrEqual(floor);
      expect(
        lift.eventMean,
        `${lift.slug} : ${lift.goodId} acheté sous caravane`,
      ).toBeLessThanOrEqual(cap);
    }

    // Les bornes de cohérence du banc des quatre cités tiennent aussi sous ces événements : besoins vitaux couverts à 98 % au
    // moins chaque jour mesuré, sauf, à 95 % au moins, les jours qu'une cargaison perdue en mer excuse (ce banc joue la perte
    // d'essai de `LOSS_TRIAL`, comme le banc à quatre cités), population qui ne baisse pas, coût du panier de 0 à 2 %, aucun site
    // ni navire arrêté.
    const excused = run.lostAt.flatMap(({ from, slug, day }) =>
      [slug, ...linkedCities(CARRIERS, from)].map((each) => ({ slug: each, day })),
    );
    expect(
      excusedShareBps(
        excused,
        SLUGS,
        days.map((day) => day.day),
      ),
      'part des jours-cités excusés par une perte en mer',
    ).toBeLessThanOrEqual(EXCUSED_SHARE_MAX_BPS);
    for (const slug of SLUGS) {
      const drift = basketDriftBps(days, slug, WINDOW);
      expect(drift, `${slug} : coût du panier`).not.toBeNull();
      expect(drift, `${slug} : coût du panier`).toBeGreaterThanOrEqual(0);
      expect(drift, `${slug} : coût du panier`).toBeLessThanOrEqual(BASKET_DRIFT_MAX_BPS);
      for (const day of days) {
        expect(
          Object.keys(day.coverage[slug] ?? {}),
          `${slug} : couverture mesurée, jour ${day.day}`,
        ).not.toHaveLength(0);
        const floor = excusedByLoss(excused, slug, day.day)
          ? LOSS_GRACE_COVERAGE_BPS
          : VITAL_COVERAGE_BPS;
        for (const [classId, coverage] of Object.entries(day.coverage[slug] ?? {}))
          expect(
            coverage,
            `${slug} : couverture de ${classId}, jour ${day.day}`,
          ).toBeGreaterThanOrEqual(floor);
      }
      expect(days.at(-1)?.population[slug], `${slug} : population`).toBeGreaterThanOrEqual(
        days[0]?.population[slug] ?? Infinity,
      );
    }
    const halted = await sql<{ n: string }>`select
      (select count(*) from game.sites where world_id = ${world.worldId} and halted_at is not null)
      + (select count(*) from game.ships where world_id = ${world.worldId} and laid_up_at is not null) as n`.execute(
      world.db,
    );
    expect(Number(halted.rows[0]?.n), 'sites ou navires arrêtés').toBe(0);
  },
);
