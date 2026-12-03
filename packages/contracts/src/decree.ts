import { z } from 'zod';
import { CONFLICT_KINDS, type ConflictKind } from './conflict';
import { houseNameSchema } from './house';

/**
 * Décrets de la cité (docs/specs/06-cites-politique-communaute.md, 6.3 ; #261). Catalogue fermé de modèles
 * paramétrés : l'archonte en charge propose, les citoyens votent, la clôture dépouille. Les bornes de
 * chaque paramètre viennent de la configuration en vigueur (section `decrees`).
 */
export const DECREE_MODELS = [
  'market_tax_rate',
  'port_dues',
  'public_works',
  'festival',
  'ostracism',
  'league_found',
  'league_join',
  'league_admit',
  'league_leave',
  'league_contribution',
  'conflict_declare',
  'conflict_peace',
  'league_conflict_contribution',
] as const;
export type DecreeModel = (typeof DECREE_MODELS)[number];

const goodId = z.string().regex(/^[a-z][a-z0-9_]{1,31}$/);
/** Plafonds techniques, ceux du schéma de configuration : les bornes de jeu sont plus étroites. */
const oboles = z.number().int().min(1).max(1_000_000_000_000);
const days = z.number().int().min(1).max(366);
const rateBps = z.number().int().min(0).max(5000);
const coefficientBps = z.number().int().min(0).max(100_000);
/**
 * Identifiant visé par un décret de ligue, rendu en minuscules : la base compare les paramètres en texte, et une
 * majuscule y ferait d'une même ligue une autre (#737).
 */
const target = z.uuid().toLowerCase();

/** Cible d'une déclaration de conflit : une cité ou une ligue, pas les deux. */
const conflictTarget = <K extends z.ZodType<ConflictKind>>(kind: K) =>
  z.union([
    z.strictObject({ kind, targetCityId: target }),
    z.strictObject({ kind, targetLeagueId: target }),
  ]);

/** Bornes des paramètres de chaque modèle ouvert (`decrees.models` de la configuration). */
export interface DecreeModelBounds {
  market_tax_rate?: { minRateBps: number; maxRateBps: number } | undefined;
  port_dues?: { minCoefficientBps: number; maxCoefficientBps: number } | undefined;
  public_works?: { minOboles: number; maxOboles: number } | undefined;
  festival?:
    | {
        minOboles: number;
        maxOboles: number;
        minDays: number;
        maxDays: number;
        goodIds: readonly string[];
        maxGoods: number;
      }
    | undefined;
  /** Règles du vote d'ostracisme (6.4, #722) : le décret lui-même n'a aucun paramètre. */
  ostracism?:
    | { votingDays: number; quorumBps: number; ostracismDays: number; intervalDays: number }
    | undefined;
  /** Ligues (6.5, #737) : sans borne, sauf les cités qu'une ligue admet au plus (`maxCities`). */
  league_found?: Record<string, never> | undefined;
  league_join?: Record<string, never> | undefined;
  league_admit?: { maxCities: number } | undefined;
  league_leave?: Record<string, never> | undefined;
  /** Contribution d'une cité au trésor de sa ligue (6.5, #738) : un montant pris au trésor de la cité. */
  league_contribution?: { minOboles: number; maxOboles: number } | undefined;
  /** Conflits (6.5, #741) : genres ouverts ; la durée et les effets se fixent au conflit, à sa déclaration. */
  conflict_declare?:
    | {
        kinds: readonly ConflictKind[];
        days: number;
        embargoSurchargeBps: number;
        privateeringDelayBps: number;
      }
    | undefined;
  conflict_peace?: Record<string, never> | undefined;
  /** Contribution du trésor d'une ligue à un conflit (6.5, #1230) : un montant pris au trésor de la ligue. */
  league_conflict_contribution?: { minOboles: number; maxOboles: number } | undefined;
}

const distinct = (values: readonly string[]) => new Set(values).size === values.length;
const proposal = <M extends DecreeModel, P extends z.ZodType>(model: M, params: P) =>
  z.strictObject({ model: z.literal(model), params });
const between = (schema: z.ZodNumber, min: number, max: number) => schema.min(min).max(max);

/** Un décret tel que proposé, dans les plafonds techniques seulement. */
export const decreeProposalSchema = z.discriminatedUnion('model', [
  proposal('market_tax_rate', z.strictObject({ rateBps })),
  proposal('port_dues', z.strictObject({ coefficientBps })),
  proposal('public_works', z.strictObject({ amountOboles: oboles })),
  proposal(
    'festival',
    z.strictObject({
      amountOboles: oboles,
      days,
      goodIds: z.array(goodId).min(1).max(20).refine(distinct, 'each good once'),
    }),
  ),
  /** Ostracisme : adopté, il ouvre un vote où chaque citoyen inscrit un nom (#722). */
  proposal('ostracism', z.strictObject({})),
  /** Ligues (#737) : fonder une ligue sous un nom, demander à entrer dans une ligue, admettre une demande, partir. */
  proposal('league_found', z.strictObject({ name: houseNameSchema })),
  proposal('league_join', z.strictObject({ leagueId: target })),
  proposal('league_admit', z.strictObject({ joinDecreeId: target })),
  proposal('league_leave', z.strictObject({})),
  /** Contribution (#738) : un montant du trésor de la cité au trésor de la ligue visée, dont elle est membre. */
  proposal('league_contribution', z.strictObject({ leagueId: target, amountOboles: oboles })),
  /** Conflits (#741) : déclarer un conflit d'un genre à une cité ou à une ligue ; faire la paix dans un conflit. */
  proposal('conflict_declare', conflictTarget(z.enum(CONFLICT_KINDS))),
  proposal('conflict_peace', z.strictObject({ conflictId: target })),
  /** Contribution de ligue (#1230) : la cité hégémon engage un montant du trésor de sa ligue dans un conflit. */
  proposal(
    'league_conflict_contribution',
    z.strictObject({ leagueId: target, conflictId: target, amountOboles: oboles }),
  ),
]);
export type DecreeProposal = z.infer<typeof decreeProposalSchema>;

/** Paramètres d'un modèle de décret. */
export type DecreeParams<M extends DecreeModel> = Extract<DecreeProposal, { model: M }>['params'];
/** Schéma des paramètres de chaque modèle ouvert, borné par la configuration. */
export type BoundedDecreeParamsSchemas = { [M in DecreeModel]?: z.ZodType<DecreeParams<M>> };

/**
 * Schémas des paramètres bornés par la configuration en vigueur : un par modèle ouvert, chaque paramètre
 * entre ses bornes, les biens d'une fête pris dans ceux qu'elle admet. Un modèle fermé n'en a pas.
 */
export function boundedDecreeParamsSchemas(bounds: DecreeModelBounds): BoundedDecreeParamsSchemas {
  const schemas: BoundedDecreeParamsSchemas = {};
  const tax = bounds.market_tax_rate;
  if (tax)
    schemas.market_tax_rate = z.strictObject({
      rateBps: between(rateBps, tax.minRateBps, tax.maxRateBps),
    });
  const port = bounds.port_dues;
  if (port)
    schemas.port_dues = z.strictObject({
      coefficientBps: between(coefficientBps, port.minCoefficientBps, port.maxCoefficientBps),
    });
  const works = bounds.public_works;
  if (works)
    schemas.public_works = z.strictObject({
      amountOboles: between(oboles, works.minOboles, works.maxOboles),
    });
  const festival = bounds.festival;
  if (festival)
    schemas.festival = z.strictObject({
      amountOboles: between(oboles, festival.minOboles, festival.maxOboles),
      days: between(days, festival.minDays, festival.maxDays),
      goodIds: z
        .array(goodId.refine((good) => festival.goodIds.includes(good), 'not a festival good'))
        .min(1)
        .max(festival.maxGoods)
        .refine(distinct, 'each good once'),
    });
  if (bounds.ostracism) schemas.ostracism = z.strictObject({});
  if (bounds.league_found) schemas.league_found = z.strictObject({ name: houseNameSchema });
  if (bounds.league_join) schemas.league_join = z.strictObject({ leagueId: target });
  if (bounds.league_admit) schemas.league_admit = z.strictObject({ joinDecreeId: target });
  if (bounds.league_leave) schemas.league_leave = z.strictObject({});
  const contribution = bounds.league_contribution;
  if (contribution)
    schemas.league_contribution = z.strictObject({
      leagueId: target,
      amountOboles: between(oboles, contribution.minOboles, contribution.maxOboles),
    });
  const conflict = bounds.conflict_declare;
  if (conflict)
    schemas.conflict_declare = conflictTarget(
      z.enum(CONFLICT_KINDS).refine((kind) => conflict.kinds.includes(kind), 'not an open kind'),
    );
  if (bounds.conflict_peace) schemas.conflict_peace = z.strictObject({ conflictId: target });
  const engaged = bounds.league_conflict_contribution;
  if (engaged)
    schemas.league_conflict_contribution = z.strictObject({
      leagueId: target,
      conflictId: target,
      amountOboles: between(oboles, engaged.minOboles, engaged.maxOboles),
    });
  return schemas;
}

/** Modèles de dépense : grands travaux, fête et contribution à la ligue (#738) prennent au trésor de la cité. */
export const SPENDING_DECREE_MODELS = ['public_works', 'festival', 'league_contribution'] as const;
const isSpendingModel = (model: DecreeModel) =>
  (SPENDING_DECREE_MODELS as readonly string[]).includes(model);

/** Montant qu'un décret prend au trésor de la cité, en oboles ; nul hors d'une dépense. */
export function decreeSpendingOboles(decree: DecreeProposal): number {
  return decree.model === 'public_works' ||
    decree.model === 'festival' ||
    decree.model === 'league_contribution'
    ? decree.params.amountOboles
    : 0;
}

/** Commande `city.proposeDecree` : l'archonte en charge propose un décret à sa cité. */
export const cityProposeDecreeInputSchema = decreeProposalSchema;
export type CityProposeDecreeInput = z.infer<typeof cityProposeDecreeInputSchema>;
export const cityProposeDecreeOutputSchema = z.object({
  decreeId: z.uuid(),
  cityId: z.uuid(),
  model: z.enum(DECREE_MODELS),
  votingClosesAt: z.iso.datetime(),
});
export type CityProposeDecreeOutput = z.infer<typeof cityProposeDecreeOutputSchema>;

/**
 * Commande `city.voteDecree` : un citoyen de la cité vote pour ou contre, une fois par maison. Le vote est
 * secret : ni la réponse, ni l'événement, ni les lectures des joueurs ne disent ce que la maison a voté.
 */
export const cityVoteDecreeInputSchema = z.strictObject({
  decreeId: z.uuid(),
  approve: z.boolean(),
});
export type CityVoteDecreeInput = z.infer<typeof cityVoteDecreeInputSchema>;
export const cityVoteDecreeOutputSchema = z.object({
  decreeId: z.uuid(),
  castAt: z.iso.datetime(),
});
export type CityVoteDecreeOutput = z.infer<typeof cityVoteDecreeOutputSchema>;

export const CITY_PROPOSE_DECREE_ERROR_CODES = [
  'HOUSE_NOT_FOUND',
  /** La maison n'est pas l'archonte en charge de sa cité. */
  'NOT_ARCHON',
  /** Le modèle n'est pas ouvert par la configuration en vigueur (ou aucun ne l'est). */
  'DECREE_MODEL_CLOSED',
  /** Un paramètre sort des bornes de la configuration en vigueur. */
  'DECREE_PARAMS_OUT_OF_BOUNDS',
  /** La dépense dépasse la part du trésor qu'un décret peut engager (`spendingCapShareBps`). */
  'SPENDING_CAP_EXCEEDED',
  /** La cité a déjà autant de décrets au vote que la configuration en admet (`maxOpenPerCity`). */
  'TOO_MANY_OPEN_DECREES',
  /** La maison est ostracisée (6.4, #722). */
  'OSTRACIZED',
  /**
   * Ostracisme : la cité a déjà un ostracisme au vote ou à ouvrir, ou en a ouvert un depuis moins de
   * `intervalDays` jours de jeu.
   */
  'OSTRACISM_TOO_SOON',
  /** Fondation ou demande d'entrée (#737) : la cité est déjà dans une ligue. */
  'IN_LEAGUE',
  /** Départ : la cité n'est dans aucune ligue ; contribution (#738) : elle n'est pas membre de la ligue visée. */
  'NOT_IN_LEAGUE',
  /**
   * Demande d'entrée, contribution de ligue à un conflit (#1230) : aucune ligue en activité de ce monde sous cet
   * identifiant.
   */
  'LEAGUE_NOT_FOUND',
  /** Admission : aucune demande d'entrée appliquée vers une ligue en activité sous cet identifiant. */
  'LEAGUE_REQUEST_NOT_FOUND',
  /** Admission, contribution de ligue à un conflit : la cité n'est pas l'hégémon de la ligue. */
  'NOT_HEGEMON',
  /** Fondation : une ligue en activité porte déjà ce nom, à la casse près. */
  'LEAGUE_NAME_TAKEN',
  /** Fondation : le nom contient un terme interdit (`moderation.bannedTerms`), comme un nom de maison. */
  'MESSAGE_REJECTED',
  /** Fondation : le compte est réduit au silence ; un nom de ligue est un texte public. */
  'SILENCED',
  /** Déclaration d'un conflit (#741) : aucune cité de ce monde ni ligue en activité sous cet identifiant. */
  'CONFLICT_TARGET_NOT_FOUND',
  /** Déclaration : la cible est la cité elle-même, ou sa ligue, ou une cité de sa ligue. */
  'SAME_CAMP',
  /** Déclaration : une cité de chaque camp sont déjà opposées dans un conflit en cours. */
  'ALREADY_IN_CONFLICT',
  /** Paix, contribution de ligue : aucun conflit en cours de ce monde sous cet identifiant. */
  'CONFLICT_NOT_FOUND',
  /**
   * Paix : la cité n'est dans aucun camp de ce conflit. Contribution de ligue : la ligue n'y est pas entrée, ou la cité
   * hégémon n'est pas dans le camp de sa ligue.
   */
  'NOT_IN_CONFLICT',
  /** Contribution de ligue (#1230) : le montant dépasse le trésor de la ligue. */
  'LEAGUE_TREASURY_SHORT',
] as const;
export const CITY_VOTE_DECREE_ERROR_CODES = [
  'HOUSE_NOT_FOUND',
  /** Aucun décret de ce monde sous cet identifiant. */
  'DECREE_NOT_FOUND',
  /** La maison n'est pas citoyenne de la cité du décret. */
  'NOT_CITIZEN',
  /** Le vote est clos ou dépouillé. */
  'VOTING_CLOSED',
  'ALREADY_VOTED',
] as const;

export const decreeProposedSchema = z.strictObject({
  type: z.literal('DecreeProposed'),
  payload: z.strictObject({
    decreeId: z.uuid(),
    cityId: z.uuid(),
    /** Maison de l'archonte qui propose. */
    houseId: z.uuid(),
    decree: decreeProposalSchema,
    votingClosesAt: z.iso.datetime(),
  }),
});
/** Un vote est déposé : l'événement nomme la maison qui vote, jamais son choix. */
export const decreeVoteCastSchema = z.strictObject({
  type: z.literal('DecreeVoteCast'),
  payload: z.strictObject({ decreeId: z.uuid(), cityId: z.uuid(), houseId: z.uuid() }),
});
const tallyPayload = z.strictObject({
  decreeId: z.uuid(),
  cityId: z.uuid(),
  model: z.enum(DECREE_MODELS),
  votesFor: z.number().int().nonnegative(),
  votesAgainst: z.number().int().nonnegative(),
  /** Citoyens de la cité à la fin du vote. */
  electorate: z.number().int().nonnegative(),
  quorumReached: z.boolean(),
});
/** Dépouillement : quorum atteint et majorité stricte des votes exprimés. */
export const decreeAdoptedSchema = z.strictObject({
  type: z.literal('DecreeAdopted'),
  payload: tallyPayload,
});
/** Dépouillement : quorum manqué, ou pas de majorité (égalité comprise). */
export const decreeRejectedSchema = z.strictObject({
  type: z.literal('DecreeRejected'),
  payload: tallyPayload,
});
/** Modèles de taux : leur application met une valeur en vigueur dans la cité (#262). */
const isRateModel = (model: DecreeModel) => model === 'market_tax_rate' || model === 'port_dues';
/**
 * Application d'un décret à la clôture : le décret tel que voté, et, pour un décret de taux (#262), le taux ou
 * le coefficient qu'il met en vigueur dans sa cité, borné par le monde, en points de base. Ils diffèrent
 * quand la configuration a resserré les bornes depuis le vote, ou ne borne plus le modèle (valeur du monde).
 * Pour un décret de dépense (#263), le montant payé par le trésor à son puits, ou au trésor de la ligue pour une
 * contribution (#738) : le montant voté, ramené au plus au maximum du modèle en vigueur. Chacun n'a que le sien.
 */
export const decreeAppliedSchema = z.strictObject({
  type: z.literal('DecreeApplied'),
  payload: z
    .strictObject({
      decreeId: z.uuid(),
      cityId: z.uuid(),
      decree: decreeProposalSchema,
      inForceBps: z.number().int().min(0).max(100_000).optional(),
      spentOboles: oboles.optional(),
    })
    .refine((payload) => isRateModel(payload.decree.model) === (payload.inForceBps !== undefined), {
      message: 'a rate decree, and only a rate decree, has a value in force',
      path: ['inForceBps'],
    })
    .refine(
      (payload) => isRateModel(payload.decree.model) === (payload.spentOboles === undefined),
      {
        message: 'a spending decree, and only a spending decree, has an amount spent',
        path: ['spentOboles'],
      },
    ),
});
/**
 * Raison de la caducité d'un décret de dépense à la clôture : le trésor ne le couvre plus (la dépense passe
 * la part `spendingCapShareBps` du trésor, lue sous son verrou), ou la configuration en vigueur ne l'ouvre plus. Une
 * contribution (#738) devient aussi caduque quand sa cité n'est plus membre de la ligue visée (`not_in_league`).
 * Un décret de ligue (#737) devient caduc aussi quand son modèle n'est plus ouvert, ou quand la ligue ne permet plus
 * son effet : cité déjà dans une ligue, nom pris par une ligue en activité, ligue qui n'est pas en activité dans le
 * monde, inconnue ou dissoute (`league_inactive`), cité qui n'est pas l'hégémon, demande d'entrée introuvable ou déjà
 * dépassée (la cité est entrée dans une ligue depuis), ligue pleine, cité hors de toute ligue.
 */
export const LEAGUE_LAPSE_REASONS = [
  'in_league',
  'name_taken',
  'league_inactive',
  'not_hegemon',
  'no_request',
  'request_stale',
  'league_full',
  'not_in_league',
] as const;
/**
 * Raison de la caducité d'un décret de conflit (#741) : déclaration d'un genre que la configuration n'ouvre plus, cible
 * inconnue du monde ou ligue dissoute, cible dans le camp de la cité (elle-même ou sa ligue), ou camps déjà opposés dans
 * un conflit en cours ; paix dans un conflit fini ou inconnu, ou d'une cité qui n'y est pas.
 */
export const CONFLICT_DECLARE_LAPSE_REASONS = [
  'kind_closed',
  'target_inactive',
  'same_camp',
  'in_conflict',
] as const;
export const CONFLICT_PEACE_LAPSE_REASONS = ['conflict_inactive', 'not_in_conflict'] as const;
/**
 * Raison de la caducité d'une contribution de ligue à un conflit (#1230) : ligue inconnue ou dissoute, cité qui n'en est
 * pas l'hégémon, conflit fini ou inconnu, ligue hors du conflit ou hégémon hors du camp de sa ligue, trésor de la ligue
 * qui ne couvre pas le montant.
 */
export const LEAGUE_CONFLICT_CONTRIBUTION_LAPSE_REASONS = [
  'league_inactive',
  'not_hegemon',
  'conflict_inactive',
  'not_in_conflict',
  'uncovered',
] as const;
export const DECREE_LAPSE_REASONS = [
  'uncovered',
  'model_closed',
  ...LEAGUE_LAPSE_REASONS,
  ...CONFLICT_DECLARE_LAPSE_REASONS,
  ...CONFLICT_PEACE_LAPSE_REASONS,
] as const;
/** Raisons propres à chaque modèle de conflit, et à la contribution de ligue (#1230), en plus de `model_closed`. */
const ownReasons: Partial<Record<DecreeModel, readonly string[]>> = {
  conflict_declare: CONFLICT_DECLARE_LAPSE_REASONS,
  conflict_peace: CONFLICT_PEACE_LAPSE_REASONS,
  league_conflict_contribution: LEAGUE_CONFLICT_CONTRIBUTION_LAPSE_REASONS,
};
const isConflictReason = (reason: string) =>
  [...CONFLICT_DECLARE_LAPSE_REASONS, ...CONFLICT_PEACE_LAPSE_REASONS].some(
    (conflict) => conflict === reason,
  );
const isLeagueModel = (model: DecreeModel) => model.startsWith('league_');
const isLeagueReason = (reason: string) =>
  (LEAGUE_LAPSE_REASONS as readonly string[]).includes(reason);
export const decreeLapsedSchema = z.strictObject({
  type: z.literal('DecreeLapsed'),
  payload: z
    .strictObject({
      decreeId: z.uuid(),
      cityId: z.uuid(),
      decree: decreeProposalSchema,
      reason: z.enum(DECREE_LAPSE_REASONS),
      capOboles: z.number().int().nonnegative().optional(),
    })
    .refine(
      (payload) => !isRateModel(payload.decree.model) && payload.decree.model !== 'ostracism',
      {
        message: 'only a spending or league decree lapses',
        path: ['decree'],
      },
    )
    // Une contribution (#738) n'a qu'une raison de ligue : sa cité n'est plus membre de la ligue visée.
    .refine(
      (payload) =>
        !isLeagueReason(payload.reason) ||
        ownReasons[payload.decree.model] !== undefined ||
        (payload.decree.model === 'league_contribution'
          ? payload.reason === 'not_in_league'
          : isLeagueModel(payload.decree.model)),
      { message: 'a league reason is for a league decree', path: ['reason'] },
    )
    // Le trésor de la ligue ne couvre pas une contribution de ligue (#1230) comme celui de la cité une dépense.
    .refine(
      (payload) =>
        payload.reason !== 'uncovered' ||
        isSpendingModel(payload.decree.model) ||
        payload.decree.model === 'league_conflict_contribution',
      { message: 'only a spending decree is uncovered', path: ['reason'] },
    )
    .refine(
      (payload) => {
        const own = ownReasons[payload.decree.model];
        return own
          ? payload.reason === 'model_closed' || own.includes(payload.reason)
          : !isConflictReason(payload.reason);
      },
      { message: 'a decree with its own reasons lapses only for them', path: ['reason'] },
    )
    .refine((payload) => (payload.reason === 'uncovered') === (payload.capOboles !== undefined), {
      message: 'an uncovered decree, and only it, says what the treasury allowed',
      path: ['capOboles'],
    }),
});
