import { z } from 'zod';

/**
 * Conflits (docs/specs/06-cites-politique-communaute.md, 6.5 ; #741). Une cité déclare par décret un embargo, un blocus
 * ou une guerre de course à une cité ou à une ligue ; sa ligue et celle de la cité visée y entrent avec leurs cités
 * (défense mutuelle). Le conflit dure un nombre de jours fixé à sa déclaration, et finit plus tôt si chaque camp
 * applique un décret de paix. Aucun effet ne détruit de bien : droit de port majoré, routes fermées, trajets allongés.
 */
export const CONFLICT_KINDS = ['embargo', 'blockade', 'privateering'] as const;
export type ConflictKind = (typeof CONFLICT_KINDS)[number];
/** Fin d'un conflit : la paix des deux camps, ou le terme de ses jours. */
export const CONFLICT_OUTCOMES = ['peace', 'expired'] as const;
export type ConflictOutcome = (typeof CONFLICT_OUTCOMES)[number];
/** Camp d'une cité dans un conflit : celui de la cité qui déclare, ou celui qui est visé. */
export const CONFLICT_SIDES = ['declarer', 'target'] as const;
export type ConflictSide = (typeof CONFLICT_SIDES)[number];

const league = z.strictObject({ leagueId: z.uuid(), name: z.string().min(1) });
/**
 * Cités d'un camp, à la déclaration : cinq au plus, comme une ligue. Ce plafond recopie celui de `league_admit.maxCities`
 * (`packages/config/src/decrees.ts`) et de la base (`league_members_at_most_five`) : ils changent ensemble.
 */
const camp = z.array(z.uuid()).min(1).max(5);

/**
 * Un conflit et ses deux camps : `cityId` est la cité qui le déclare, `declaringLeague` sa ligue ; la cible est une cité
 * (`targetCityId`, avec sa ligue s'il en est une) ou une ligue (`targetLeague` seule). Les camps sont disjoints.
 */
const conflict = z.strictObject({
  conflictId: z.uuid(),
  kind: z.enum(CONFLICT_KINDS),
  cityId: z.uuid(),
  declaringLeague: league.nullable(),
  targetCityId: z.uuid().nullable(),
  targetLeague: league.nullable(),
  declarers: camp,
  targets: camp,
});
type Conflict = z.infer<typeof conflict>;
const withCamps = <T extends z.ZodType<Conflict>>(schema: T) =>
  schema
    .refine((c) => c.targetCityId !== null || c.targetLeague !== null, {
      message: 'a conflict targets a city or a league',
      path: ['targetCityId'],
    })
    .refine(
      (c) =>
        c.declarers.includes(c.cityId) &&
        (c.targetCityId === null || c.targets.includes(c.targetCityId)),
      { message: 'each camp holds the city that leads it', path: ['declarers'] },
    )
    .refine(
      (c) => new Set([...c.declarers, ...c.targets]).size === c.declarers.length + c.targets.length,
      { message: 'a city is in one camp, once', path: ['targets'] },
    );

/**
 * Déclaration : le décret appliqué de la cité qui déclare, l'effet fixé à la déclaration (majoration de l'embargo ou
 * allongement de la guerre de course, en points de base ; nul pour un blocus), et les jours de jeu du conflit, du jour
 * que la clôture de la déclaration ouvre (`startDay`) au jour dont la clôture y met fin (`endDay`).
 */
export const conflictDeclaredSchema = z.strictObject({
  type: z.literal('ConflictDeclared'),
  payload: withCamps(
    conflict.extend({
      decreeId: z.uuid(),
      effectBps: z.number().int().min(0).max(10_000),
      startDay: z.number().int().nonnegative(),
      endDay: z.number().int().positive(),
    }),
  )
    .refine((c) => c.endDay > c.startDay, { message: 'a conflict lasts', path: ['endDay'] })
    .refine((c) => c.kind !== 'blockade' || c.effectBps === 0, {
      message: 'a blockade closes routes, at no rate',
      path: ['effectBps'],
    }),
});
/** Fin : par la paix, sous le décret qui l'a conclue (le second camp), ou au terme de ses jours (`expired`). */
export const conflictEndedSchema = z.strictObject({
  type: z.literal('ConflictEnded'),
  payload: withCamps(
    conflict.extend({
      outcome: z.enum(CONFLICT_OUTCOMES),
      decreeId: z.uuid().nullable(),
      endedDay: z.number().int().nonnegative(),
    }),
  ).refine((c) => (c.outcome === 'peace') === (c.decreeId !== null), {
    message: 'a peace, and only a peace, has its decree',
    path: ['decreeId'],
  }),
});
