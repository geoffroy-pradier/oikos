import {
  CONFLICT_KINDS,
  CONFLICT_OUTCOMES,
  CONFLICT_SIDES,
  type ConflictContributeInput,
} from '@oikos/contracts';
import { contributionValue } from '@oikos/sim';
import { z } from 'zod';
import type { ShipRow } from './fleet';
import type { ShipClassRule } from './ship-rules';

const id = z.string().min(1);
const day = z.number().int().nonnegative();
const at = z.string().transform((value, ctx) => {
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) ctx.addIssue({ code: 'custom', message: 'not an instant' });
  return ms;
});

export const CONFLICT_COLUMNS =
  'id, kind, declaring_city_id, declaring_league_id, target_city_id, target_league_id, effect_bps, start_day, end_day, ended_at, outcome';

/** Un conflit tel que la vue publique `conflicts` le rend ; `endedAt` nul : en cours. */
export interface Conflict {
  id: string;
  kind: (typeof CONFLICT_KINDS)[number];
  declaringCityId: string;
  declaringLeagueId: string | null;
  targetCityId: string | null;
  targetLeagueId: string | null;
  effectBps: number;
  startDay: number;
  endDay: number;
  endedAt: number | null;
  outcome: (typeof CONFLICT_OUTCOMES)[number] | null;
}

const conflictRow = z.object({
  id,
  kind: z.enum(CONFLICT_KINDS),
  declaring_city_id: id,
  declaring_league_id: id.nullable(),
  target_city_id: id.nullable(),
  target_league_id: id.nullable(),
  effect_bps: z.number().int().min(0).max(10_000),
  start_day: day,
  end_day: day,
  ended_at: at.nullable(),
  outcome: z.enum(CONFLICT_OUTCOMES).nullable(),
});

export function parseConflicts(rows: unknown): Conflict[] | null {
  const parsed = z.array(conflictRow).safeParse(rows);
  if (!parsed.success) return null;
  return parsed.data
    .map((row) => ({
      id: row.id,
      kind: row.kind,
      declaringCityId: row.declaring_city_id,
      declaringLeagueId: row.declaring_league_id,
      targetCityId: row.target_city_id,
      targetLeagueId: row.target_league_id,
      effectBps: row.effect_bps,
      startDay: row.start_day,
      endDay: row.end_day,
      endedAt: row.ended_at,
      outcome: row.outcome,
    }))
    .sort((a, b) => b.startDay - a.startDay || a.id.localeCompare(b.id));
}

export interface ConflictSide {
  conflictId: string;
  cityId: string;
  side: (typeof CONFLICT_SIDES)[number];
}

/** Camps lus ; `null` si une ligne est illisible. */
export function parseConflictSides(rows: unknown): ConflictSide[] | null {
  const parsed = z
    .array(z.object({ conflict_id: id, city_id: id, side: z.enum(CONFLICT_SIDES) }))
    .safeParse(rows);
  return parsed.success
    ? parsed.data.map((row) => ({
        conflictId: row.conflict_id,
        cityId: row.city_id,
        side: row.side,
      }))
    : null;
}

/** Jours restants d'un conflit en cours : il finit à la clôture qui ouvre `endDay` (6.5), jamais moins de zéro. */
export const daysLeft = (conflict: Conflict, today: number) => Math.max(0, conflict.endDay - today);

/** Cités de chaque camp d'un conflit, par identifiant de conflit. */
export function campsOf(sides: readonly ConflictSide[]) {
  const camps = new Map<string, { declarer: string[]; target: string[] }>();
  for (const side of sides) {
    const camp = camps.get(side.conflictId) ?? { declarer: [], target: [] };
    camp[side.side].push(side.cityId);
    camps.set(side.conflictId, camp);
  }
  return camps;
}

/** Valeur que la maison a apportée à chaque conflit (vue `my_conflict_contributions`), en oboles. */
export function parseContributions(rows: unknown): Map<string, number> | null {
  const parsed = z
    .array(z.object({ conflict_id: id, value_oboles: z.number().int().nonnegative() }))
    .safeParse(rows);
  if (!parsed.success) return null;
  const totals = new Map<string, number>();
  for (const row of parsed.data)
    totals.set(row.conflict_id, (totals.get(row.conflict_id) ?? 0) + row.value_oboles);
  return totals;
}

/** Résolution d'un conflit fini (vue `conflict_resolutions`) : scores des camps, vainqueur et tribut. */
export interface Resolution {
  declarerScore: number;
  targetScore: number;
  winnerSide: (typeof CONFLICT_SIDES)[number] | null;
  tributeOboles: number;
}

/** Résolutions par conflit ; `null` si une ligne est illisible. */
export function parseResolutions(rows: unknown): Map<string, Resolution> | null {
  const score = z.number().int().nonnegative();
  const parsed = z
    .array(
      z.object({
        conflict_id: id,
        declarer_score: score,
        target_score: score,
        winner_side: z.enum(CONFLICT_SIDES).nullable(),
        tribute_oboles: score,
      }),
    )
    .safeParse(rows);
  if (!parsed.success) return null;
  return new Map(
    parsed.data.map((row) => [
      row.conflict_id,
      {
        declarerScore: row.declarer_score,
        targetScore: row.target_score,
        winnerSide: row.winner_side,
        tributeOboles: row.tribute_oboles,
      },
    ]),
  );
}

/** Règles publiques de la contribution (vue `conflict_rules`, #1287) : vivres acceptés, chacun à son prix de référence. */
export interface ConflictRules {
  tributeShareBps: number;
  honorGain: number;
  supplies: { goodId: string; referencePriceOboles: number }[];
}

const rulesRow = z.object({
  tribute_share_bps: z.number().int().min(0).max(10_000),
  honor_gain: z.number().int().nonnegative(),
  supplies: z.array(
    z.object({
      goodId: id,
      referencePriceOboles: z.number().int().nonnegative(),
    }),
  ),
});

/**
 * Règles lues dans la vue `conflict_rules` : aucune ligne, la configuration n'ouvre aucune contribution (`open: false`) ;
 * `null` si la ligne est illisible, l'écran annonce alors un échec.
 */
export function parseConflictRules(
  rows: unknown,
): { open: false } | { open: true; rules: ConflictRules } | null {
  if (Array.isArray(rows) && rows.length === 0) return { open: false };
  const parsed = z.array(rulesRow).length(1).safeParse(rows);
  const row = parsed.success ? parsed.data[0] : undefined;
  return row
    ? {
        open: true,
        rules: {
          tributeShareBps: row.tribute_share_bps,
          honorGain: row.honor_gain,
          supplies: row.supplies,
        },
      }
    : null;
}

/** Une galère de la maison que la feuille propose : à quai dans sa cité, en service, sans cargaison (6.5). */
export interface EligibleGalley {
  ship: ShipRow;
  /** Valeur au score : le prix d'achat de sa classe, lu dans `ship_rules`. */
  valueOboles: number;
}

/**
 * Galères que la maison peut engager : à quai dans sa cité, armées, sans cargaison, et engagées dans aucun conflit en
 * cours (`engaged_conflict_id` de `my_ships`, #1327), que l'API refuserait (`SHIP_ENGAGED`).
 */
export function eligibleGalleys(
  ships: readonly ShipRow[],
  classes: readonly ShipClassRule[],
  cityId: string,
): EligibleGalley[] {
  return ships.flatMap((ship) => {
    const shipClass = classes.find((candidate) => candidate.id === ship.class_id);
    return shipClass?.capacityUnits === 0 &&
      ship.docked_city_id === cityId &&
      !ship.laid_up_at &&
      !ship.engaged_conflict_id
      ? [{ ship, valueOboles: shipClass.purchaseCostOboles }]
      : [];
  });
}

/** Ce que la maison s'apprête à verser : oboles, quantité par vivre, galères choisies. */
export interface ContributionDraft {
  oboles: number;
  supplies: Readonly<Record<string, number>>;
  galleys: readonly EligibleGalley[];
}

/** Vivres versés, un seul par bien, dans l'ordre des identifiants, sans quantité nulle. */
const suppliesOf = (draft: ContributionDraft) =>
  Object.entries(draft.supplies)
    .filter(([, quantity]) => quantity > 0)
    .map(([goodId, quantity]) => ({ goodId, quantity }))
    .sort((a, b) => (a.goodId < b.goodId ? -1 : a.goodId > b.goodId ? 1 : 0));

/**
 * Valeur de la contribution, calculée comme l'API (`contributionValue`) au prix de référence de chaque vivre et au prix
 * d'achat de chaque galère. `null` si un vivre n'est pas accepté ou si la valeur sort des entiers sûrs.
 */
export function quoteContribution(draft: ContributionDraft, rules: ConflictRules) {
  const supplies = suppliesOf(draft).map(({ goodId, quantity }) => ({
    quantity,
    referencePriceOboles: rules.supplies.find((row) => row.goodId === goodId)?.referencePriceOboles,
  }));
  if (supplies.some((row) => row.referencePriceOboles === undefined)) return null;
  try {
    return contributionValue({
      oboles: draft.oboles,
      supplies: supplies.map((row) => ({
        quantity: row.quantity,
        referencePriceOboles: row.referencePriceOboles ?? 0,
      })),
      galleys: draft.galleys.map((galley) => ({ purchaseCostOboles: galley.valueOboles })),
    });
  } catch {
    return null;
  }
}

/** Entrée de `conflict.contribute` : la valeur vue accompagne la saisie, l'API refuse une autre valeur en vigueur. */
export const contributionInput = (
  conflictId: string,
  draft: ContributionDraft,
  valueOboles: number,
): ConflictContributeInput => ({
  conflictId,
  oboles: draft.oboles,
  supplies: suppliesOf(draft),
  galleyShipIds: draft.galleys.map((galley) => galley.ship.id),
  expectedValueOboles: valueOboles,
});
