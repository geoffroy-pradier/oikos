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

const goodId = z.string().regex(/^[a-z][a-z0-9_]{1,31}$/);
const supply = z.strictObject({ goodId, quantity: z.number().int().positive().max(1_000_000) });
const oboles = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);

/**
 * Commande `conflict.contribute` (6.5, #742) : une maison citoyenne d'une cité d'un camp d'un conflit en cours y
 * contribue en oboles (mercenaires, détruites), en vivres de son stock libre dans sa cité (détruits) et en galères à quai
 * (engagées jusqu'à la fin du conflit). La valeur vue fait foi : une autre valeur en vigueur est refusée.
 */
export const conflictContributeInputSchema = z
  .strictObject({
    conflictId: z.uuid(),
    oboles: z.number().int().min(0).max(1_000_000_000_000),
    /** Vivres, dans un ordre quelconque, chaque bien une fois. */
    supplies: z
      .array(supply)
      .max(20)
      .refine((rows) => new Set(rows.map((row) => row.goodId)).size === rows.length, {
        message: 'each good is listed once',
      }),
    /** Galères de la maison, chacune une fois. */
    galleyShipIds: z
      .array(z.uuid())
      .max(20)
      .refine((ids) => new Set(ids.map((id) => id.toLowerCase())).size === ids.length, {
        message: 'each galley is listed once',
      }),
    /** Valeur que le joueur a vue : une autre valeur en vigueur est refusée (`VALUE_CHANGED`), rien n'est versé. */
    expectedValueOboles: oboles,
  })
  .refine(
    (input) => input.oboles > 0 || input.supplies.length > 0 || input.galleyShipIds.length > 0,
    { message: 'a contribution gives oboles, supplies or galleys', path: ['oboles'] },
  );
export type ConflictContributeInput = z.infer<typeof conflictContributeInputSchema>;

export const conflictContributeOutputSchema = z.object({
  contributionId: z.uuid(),
  conflictId: z.uuid(),
  side: z.enum(CONFLICT_SIDES),
  oboles,
  /** Vivres versés, dans l'ordre des identifiants. */
  supplies: z.array(supply),
  /** Galères engagées, dans l'ordre des identifiants. */
  galleyShipIds: z.array(z.uuid()),
  valueOboles: oboles,
});
export type ConflictContributeOutput = z.infer<typeof conflictContributeOutputSchema>;

export const CONFLICT_CONTRIBUTE_ERROR_CODES = [
  'HOUSE_NOT_FOUND',
  /** La configuration en vigueur n'ouvre aucune contribution (section `conflicts` absente). */
  'CONTRIBUTIONS_CLOSED',
  /** Conflit inconnu du monde de la maison, ou fini. */
  'CONFLICT_NOT_FOUND',
  /** La maison n'est pas citoyenne de sa cité (métèque) : seule une maison citoyenne contribue. */
  'NOT_CITIZEN',
  /** La cité de la maison n'est dans aucun camp du conflit. */
  'NOT_IN_CONFLICT',
  /** Un bien n'est pas un vivre de la configuration en vigueur. */
  'GOOD_NOT_SUPPLY',
  /** Navire inconnu, ou d'une autre maison : indiscernables. */
  'SHIP_NOT_FOUND',
  /** Le navire n'est pas une galère : sa classe porte une cargaison, ou n'est plus en service. */
  'SHIP_NOT_GALLEY',
  /** La galère est en mer ou désarmée. */
  'SHIP_NOT_READY',
  /** La galère est déjà engagée dans un conflit en cours. */
  'SHIP_ENGAGED',
  /** La valeur en vigueur n'est pas celle que le client a envoyée : rien n'est versé. */
  'VALUE_CHANGED',
  /** La valeur de la contribution, ou le score de son camp, dépasserait le plus grand entier sûr : rien n'est versé. */
  'CONTRIBUTION_TOO_LARGE',
  'INSUFFICIENT_FUNDS',
  /** Le stock libre de la maison dans sa cité, hors réservations des ventes, ne couvre pas les vivres. */
  'INSUFFICIENT_STOCK',
] as const;
export type ConflictContributeErrorCode = (typeof CONFLICT_CONTRIBUTE_ERROR_CODES)[number];

/** Une contribution : sa maison, sa cité et son camp, ce qu'elle donne et sa valeur au score de son camp. */
export const conflictContributedSchema = z.strictObject({
  type: z.literal('ConflictContributed'),
  payload: z.strictObject({
    contributionId: z.uuid(),
    conflictId: z.uuid(),
    houseId: z.uuid(),
    cityId: z.uuid(),
    side: z.enum(CONFLICT_SIDES),
    oboles,
    supplies: z.array(supply),
    galleyShipIds: z.array(z.uuid()),
    valueOboles: oboles.refine((value) => value > 0, 'a contribution is worth something'),
  }),
});

const share = z.strictObject({ cityId: z.uuid(), oboles: oboles.refine((value) => value > 0) });
/**
 * Résolution d'un conflit fini (6.5, #742) : le score de chaque camp, le vainqueur (aucun à égalité ni après une paix),
 * le tribut versé par chaque cité vaincue et reçu par chaque cité victorieuse, du même total, et le nombre de maisons
 * créditées de Timè.
 */
export const conflictResolvedSchema = z.strictObject({
  type: z.literal('ConflictResolved'),
  payload: z
    .strictObject({
      conflictId: z.uuid(),
      outcome: z.enum(CONFLICT_OUTCOMES),
      resolvedDay: z.number().int().nonnegative(),
      declarerScore: oboles,
      targetScore: oboles,
      winner: z.enum(CONFLICT_SIDES).nullable(),
      tributeOboles: oboles,
      paid: z.array(share),
      received: z.array(share),
    })
    .refine((r) => r.winner !== null || r.tributeOboles === 0, {
      message: 'only a winner levies a tribute',
      path: ['tributeOboles'],
    })
    .refine(
      (r) =>
        r.paid.reduce((sum, s) => sum + s.oboles, 0) === r.tributeOboles &&
        r.received.reduce((sum, s) => sum + s.oboles, 0) === r.tributeOboles,
      { message: 'a tribute creates no money', path: ['received'] },
    ),
});
