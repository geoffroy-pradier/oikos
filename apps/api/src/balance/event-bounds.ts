import type { DayMeasure } from './measures';
import type { YieldTally } from './events';

/*
 * Mesures du banc des événements (#1310, docs/specs/05-economie.md 5.5) : ce que la bonne année et la caravane ont changé
 * à ce que le monde a rendu et demandé, comparé au même monde sans l'événement. Calculs purs, sur les mesures du banc.
 */

/** Une caravane planifiée : son bien, sa cité et ses jours, comptés depuis le jour 0 du banc (`fin` exclue). */
export interface CaravanSpan {
  slug: string;
  goodId: string;
  startDay: number;
  endDay: number;
  magnitudeBps: number;
}

/**
 * Plancher de la hausse de la demande des PNJ pendant une caravane : au moins la moitié de la plus faible ampleur qui la
 * porte (`caravanDemandBoosts` relève la demande de toute l'ampleur ; un stock qui manque la rogne, jamais plus de moitié).
 * Mesuré sur la graine du banc, le volume acheté monte de 100 % à 150 % de l'ampleur selon le stock de la cité.
 */
export const CARAVAN_LIFT_FLOOR_SHARE = 0.5;
/**
 * Plafond : le volume ne dépasse pas la base relevée d'une fois et demie la plus forte ampleur, `1 + 1,5 × ampleur`. Une
 * caravane comptée deux fois (deux hausses pour un seul événement) le franchirait. Mesuré : de 0,81 à 0,90 de ce plafond.
 */
export const CARAVAN_LIFT_CAP_SHARE = 1.5;
/**
 * Jours mesurés, au début du banc, où les stocks des cités finissent de se garnir (le vin de Kallistè n'y atteint pas encore
 * sa demande) : la comparaison de la caravane à sa base ne les compte pas. C'est la première fenêtre de moyenne du banc.
 */
export const STOCK_SETTLING_DAYS = 10;

/** Volume qu'achètent les PNJ d'une cité pour un bien, par jour mesuré : les échanges moins ceux des ordres d'achat de maisons. */
export const npcVolumes = (days: readonly DayMeasure[], slug: string, goodId: string) =>
  days.map((day) => ({
    day: day.day,
    volume: (day.traded[slug]?.[goodId]?.volume ?? 0) - (day.bought[slug]?.[goodId]?.volume ?? 0),
  }));

const mean = (values: readonly number[]) =>
  values.reduce((sum, value) => sum + value, 0) / (values.length || 1);

export interface CaravanLift {
  slug: string;
  goodId: string;
  /** Jours mesurés sous une caravane de ce bien dans cette cité, et volume moyen des PNJ ces jours-là. */
  eventDays: number;
  eventMean: number;
  /** Volume moyen des autres jours mesurés, sans caravane de ce couple. */
  baseMean: number;
  /** Plus faible et plus forte ampleur des caravanes du couple, en points de base. */
  minBps: number;
  maxBps: number;
}

/** Pour chaque couple cité-bien qui a connu une caravane un jour mesuré, le volume des PNJ sous elle et hors d'elle. */
export function caravanLifts(days: readonly DayMeasure[], spans: readonly CaravanSpan[]) {
  const pairs = new Map<string, CaravanSpan[]>();
  for (const span of spans)
    pairs.set(`${span.slug}/${span.goodId}`, [
      ...(pairs.get(`${span.slug}/${span.goodId}`) ?? []),
      span,
    ]);
  const lifts: CaravanLift[] = [];
  for (const all of pairs.values()) {
    const [first] = all;
    if (!first) continue;
    const { slug, goodId } = first;
    const volumes = npcVolumes(days, slug, goodId);
    // Les caravanes du couple dont au moins un jour est mesuré : les autres n'ont rien changé à ce que le banc a vu.
    const own = all.filter((span) =>
      volumes.some(({ day }) => day >= span.startDay && day < span.endDay),
    );
    const under = (day: number) => own.some((span) => day >= span.startDay && day < span.endDay);
    const inside = volumes.filter(({ day }) => under(day));
    if (inside.length === 0) continue;
    const magnitudes = own.map((span) => span.magnitudeBps);
    lifts.push({
      slug,
      goodId,
      eventDays: inside.length,
      eventMean: mean(inside.map(({ volume }) => volume)),
      baseMean: mean(volumes.filter(({ day }) => !under(day)).map(({ volume }) => volume)),
      minBps: Math.min(...magnitudes),
      maxBps: Math.max(...magnitudes),
    });
  }
  return lifts;
}

/** Plage de volume moyen des PNJ que tient une caravane : `[plancher, plafond]` (`CARAVAN_LIFT_*`). */
export const caravanRange = (lift: CaravanLift) => ({
  floor: lift.baseMean * (1 + (lift.minBps * CARAVAN_LIFT_FLOOR_SHARE) / 10_000),
  cap: lift.baseMean * (1 + (lift.maxBps * CARAVAN_LIFT_CAP_SHARE) / 10_000),
});

/** Gain de rendement d'une cité sous un modèle, en points de base de ce qu'elle aurait récolté sans événement. */
export function yieldGainBps(tally: ReadonlyMap<string, YieldTally>, slug: string, model: string) {
  const found = tally.get(`${slug}/${model}`);
  if (!found || found.baseline === 0) return null;
  return Math.round(((found.actual - found.baseline) * 10_000) / found.baseline);
}
