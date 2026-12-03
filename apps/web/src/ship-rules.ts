import {
  cityPortDuesCoefficientBps,
  DEFAULT_PORT_DUES,
  portDuesBaseOboles,
  routeLossRiskBps,
  routeProvisionsOboles,
  routeStormLossRiskBps,
  shipLossRiskBpsSchema,
  shipRoute,
  upkeepDailyObolesSchema,
} from '@oikos/config/schema';
import {
  convoyLossRiskReductionBps,
  departureCost,
  embargoedPortDuesCoefficientBps,
  voyageDurationSeconds,
} from '@oikos/sim';
import { z } from 'zod';

const name = z.string().min(1);
const positiveInt = z.number().int().positive();
const fee = z.number().int().nonnegative();
/**
 * Ce que le client lit des règles du transport (vue `public.ship_rules`, section `ships` de la
 * configuration en vigueur). Schéma souple sur la forme, comme `site-rules.ts` : un champ nouveau reste
 * lisible. Les valeurs sont tenues : un prix, une durée ou une vitesse qui ne sont pas des entiers
 * positifs font échouer la lecture. L'API fait foi ; le client ne s'en sert que pour proposer et annoncer.
 */
const shipsSchema = z.object({
  classes: z.array(
    z.object({
      id: name,
      // Nulle pour une galère d'escorte (#740), qui ne porte rien.
      capacityUnits: z.number().int().nonnegative(),
      speedBps: positiveInt,
      purchaseCostOboles: positiveInt,
      dailyUpkeepOboles: upkeepDailyObolesSchema.default(0),
      // Version publiée avant l'escorte (#740) : aucune réduction du risque, comme pour l'API.
      lossRiskReductionBps: shipLossRiskBpsSchema.default(0),
    }),
  ),
  // Version publiée avant les voyages : aucune route, aucun droit de port, comme pour l'API.
  routes: z
    .array(
      z.object({
        cities: z.tuple([name, name]),
        hours: positiveInt,
        provisionsOboles: z.record(name, fee),
        // Version publiée avant les pertes en mer (#730) : aucun risque, comme pour l'API.
        lossRiskBps: shipLossRiskBpsSchema.default(0),
        stormLossRiskBps: shipLossRiskBpsSchema.default(0),
      }),
    )
    .default([]),
  portDues: z
    .object({
      byClassOboles: z.record(name, fee),
      burnShareBps: z.number().int().min(0).max(10_000),
      cityCoefficientBps: z.record(name, fee),
      /**
       * Remise du droit de port dans chaque port de la ligue de la cité de la maison (6.5, #738), en points de base :
       * lue dans `city_rates` par `withCityCoefficients`, jamais dans la configuration du transport.
       */
      memberDiscountBps: z.record(name, z.number().int().min(0).max(10_000)).optional(),
    })
    .default(DEFAULT_PORT_DUES),
});
export type ShipRules = z.infer<typeof shipsSchema>;
export type ShipClassRule = ShipRules['classes'][number];

/**
 * Règles du transport lues dans la ligne de `ship_rules`. Section absente (version publiée avant le
 * transport) : aucune classe, aucune route. `null` si la ligne est illisible : l'écran annonce un échec.
 */
export function parseShipRules(row: unknown): ShipRules | null {
  const ships = (row as { ships?: unknown } | null)?.ships ?? null;
  if (ships === null) return { classes: [], routes: [], portDues: DEFAULT_PORT_DUES };
  const parsed = shipsSchema.safeParse(ships);
  return parsed.success ? parsed.data : null;
}

const coefficientRowsSchema = z.array(
  z.object({
    city_id: name,
    port_dues_coefficient_bps: z.number().int().min(0).max(100_000),
    // Ligue de la cité et remise de son port entre membres (#738) ; absentes, aucune remise.
    league_id: name.nullable().optional(),
    port_dues_discount_bps: z.number().int().min(0).max(10_000).optional(),
    // Majoration de l'embargo de ce port contre la cité de la maison (#742) ; absente ou nulle, aucune.
    port_dues_embargo_bps: z.number().int().min(0).max(10_000).nullable().optional(),
  }),
);
/**
 * Règles du transport au coefficient de droit de port en vigueur de chaque cité du monde de la maison (vue
 * `public.city_rates` : dernier décret appliqué, sinon la configuration, 5.6). `slugs` donne l'identifiant de
 * configuration de chaque cité du monde ; les lignes des autres mondes sont ignorées, une cité sans ligne
 * garde le coefficient de la configuration. Les ports des autres cités de la ligue de `homeCityId`, la cité de la
 * maison, ont la remise entre membres (6.5, #738), comme l'API la calcule ; le port d'une cité qui a déclaré un embargo
 * en cours à la cité de la maison, le coefficient majoré de l'embargo (#742), comme l'API. `null` si une ligne est
 * illisible.
 */
export function withCityCoefficients(
  rules: ShipRules,
  rows: unknown,
  slugs: ReadonlyMap<string, string>,
  homeCityId?: string,
): ShipRules | null {
  const parsed = coefficientRowsSchema.safeParse(rows);
  if (!parsed.success) return null;
  const inForce = { ...rules.portDues.cityCoefficientBps };
  const home = parsed.data.find((row) => row.city_id === homeCityId)?.league_id ?? null;
  const discounts: Record<string, number> = {};
  for (const row of parsed.data) {
    const slug = slugs.get(row.city_id);
    if (slug === undefined) continue;
    inForce[slug] = embargoedPortDuesCoefficientBps(
      row.port_dues_coefficient_bps,
      row.port_dues_embargo_bps ?? 0,
    );
    // Entre cités membres différentes seulement : pas de remise dans le port de la cité de la maison.
    if (
      home !== null &&
      row.city_id !== homeCityId &&
      row.league_id === home &&
      row.port_dues_discount_bps
    )
      discounts[slug] = row.port_dues_discount_bps;
  }
  const portDues = { ...rules.portDues, cityCoefficientBps: inForce };
  delete portDues.memberDiscountBps;
  return {
    ...rules,
    portDues:
      Object.keys(discounts).length > 0 ? { ...portDues, memberDiscountBps: discounts } : portDues,
  };
}

/** Cités reliées à `fromSlug` par une route, avec la durée de référence en heures, triées par durée. */
export function destinationsFrom(rules: ShipRules, fromSlug: string) {
  return rules.routes
    .flatMap(({ cities: [a, b], hours }) => {
      if (a === fromSlug) return [{ slug: b, hours }];
      if (b === fromSlug) return [{ slug: a, hours }];
      return [];
    })
    .sort((left, right) => left.hours - right.hours || left.slug.localeCompare(right.slug));
}

export interface DepartureQuote {
  provisionsOboles: number;
  portDuesOboles: number;
  totalOboles: number;
  /** Durée du trajet pour cette classe, en secondes (arrondie à la seconde supérieure, comme l'API). */
  durationSeconds: number;
  /** Risque de perte de la cargaison par temps calme, et sa majoration pendant une tempête (#730), en points de base. */
  lossRiskBps: number;
  stormLossRiskBps: number;
}

/**
 * Coût et durée d'un départ, calculés comme l'API (`voyage.depart`) : provisions de la route pour la
 * classe, plus droit de port de la cité d'arrivée, remisé dans un port de la ligue de la maison. `null` sans route ou pour une classe inconnue.
 */
export function quoteDeparture(
  rules: ShipRules,
  classId: string,
  fromSlug: string,
  toSlug: string,
): DepartureQuote | null {
  const shipClass = rules.classes.find((candidate) => candidate.id === classId);
  const config = { ships: rules };
  const route = shipRoute(config, fromSlug, toSlug);
  if (!shipClass || !route) return null;
  const cost = departureCost({
    provisionsOboles: routeProvisionsOboles(route, classId),
    portDuesBaseOboles: portDuesBaseOboles(config, classId),
    cityCoefficientBps: cityPortDuesCoefficientBps(config, toSlug),
    burnShareBps: rules.portDues.burnShareBps,
    portDuesDiscountBps: rules.portDues.memberDiscountBps?.[toSlug] ?? 0,
  });
  return {
    provisionsOboles: cost.provisionsOboles,
    portDuesOboles: cost.portDues.oboles,
    totalOboles: cost.totalOboles,
    durationSeconds: voyageDurationSeconds(route.hours, shipClass.speedBps),
    lossRiskBps: routeLossRiskBps(route),
    stormLossRiskBps: routeStormLossRiskBps(route),
  };
}

export interface ConvoyQuote extends DepartureQuote {
  /** Réduction du risque de perte du convoi (#740), en points de base : celle de son meilleur navire, le navire compris. */
  lossRiskReductionBps: number;
}

/**
 * Coût, durée et réduction du risque d'un convoi (#740), calculés comme l'API : chaque navire paie les provisions et le
 * droit de port de sa classe, arrondis pour lui seul ; le convoi va à la vitesse du plus lent ; la meilleure réduction
 * de ses navires, le navire escorté compris (#1152), réduit le risque. `classIds` : la classe du navire, puis celle de
 * chaque galère. `null` sans route ou pour une classe inconnue.
 */
export function quoteConvoy(
  rules: ShipRules,
  classIds: readonly [string, ...string[]],
  fromSlug: string,
  toSlug: string,
): ConvoyQuote | null {
  const quotes = classIds.map((classId) => quoteDeparture(rules, classId, fromSlug, toSlug));
  if (quotes.some((quote) => quote === null)) return null;
  const members = quotes as DepartureQuote[];
  const [lead] = members as [DepartureQuote];
  const sum = (part: (quote: DepartureQuote) => number) =>
    members.reduce((total, quote) => total + part(quote), 0);
  return {
    provisionsOboles: sum((quote) => quote.provisionsOboles),
    portDuesOboles: sum((quote) => quote.portDuesOboles),
    totalOboles: sum((quote) => quote.totalOboles),
    durationSeconds: Math.max(...members.map((quote) => quote.durationSeconds)),
    lossRiskBps: lead.lossRiskBps,
    stormLossRiskBps: lead.stormLossRiskBps,
    lossRiskReductionBps: convoyLossRiskReductionBps(
      classIds.map(
        (classId) =>
          rules.classes.find((candidate) => candidate.id === classId)?.lossRiskReductionBps ?? 0,
      ),
    ),
  };
}

/**
 * Galères qui peuvent escorter `ship` (#740) : les autres navires de la maison, à quai et armés dans sa cité, d'une
 * classe en vigueur qui ne porte aucune cargaison, dans l'ordre de `ships`. Aucune pour un navire qui ne porte rien
 * lui-même : une galère seule, sur lest, n'a rien à protéger.
 */
export function escortCandidates<
  T extends { id: string; class_id: string; docked_city_id: string | null; laid_up_at: unknown },
>(rules: ShipRules, ship: T, ships: readonly T[]): T[] {
  const capacityOf = (classId: string) =>
    rules.classes.find((candidate) => candidate.id === classId)?.capacityUnits;
  if (!capacityOf(ship.class_id) || ship.docked_city_id === null) return [];
  return ships.filter(
    (other) =>
      other.id !== ship.id &&
      other.docked_city_id === ship.docked_city_id &&
      other.laid_up_at === null &&
      capacityOf(other.class_id) === 0,
  );
}
