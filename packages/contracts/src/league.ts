import { z } from 'zod';

/**
 * Ligues (docs/specs/06-cites-politique-communaute.md, 6.5 ; #737). Une cité fonde une ligue par décret, une autre
 * demande à y entrer et la cité hégémon l'admet par décret, une cité la quitte par décret ; une ligue réduite à une
 * seule cité se dissout. La clôture écrit ces faits et les annonce ; chaque événement porte le nom de la ligue, que
 * la chronique cite.
 */
export const LEAGUE_EXIT_REASONS = ['left', 'dissolved'] as const;
export type LeagueExitReason = (typeof LEAGUE_EXIT_REASONS)[number];

const league = { leagueId: z.uuid(), name: z.string().min(1) };

/**
 * Issue du dépouillement de l'élection de l'hégémon (#739) : la cité seule en tête est élue (`elected`), une égalité,
 * sans bulletin comprise, garde l'hégémon sortant (`tie`) ; une ligue dissoute avant le dépouillement n'élit personne.
 */
export const HEGEMON_OUTCOMES = ['elected', 'tie', 'dissolved'] as const;
export type HegemonOutcome = (typeof HEGEMON_OUTCOMES)[number];

/** Fondation : la cité du décret fonde la ligue, en est le premier membre et l'hégémon. */
export const leagueFoundedSchema = z.strictObject({
  type: z.literal('LeagueFounded'),
  payload: z.strictObject({ ...league, decreeId: z.uuid(), cityId: z.uuid() }),
});
/** Entrée : la cité hégémon (`hegemonCityId`) admet par son décret la demande d'entrée de `cityId`. */
export const leagueJoinedSchema = z.strictObject({
  type: z.literal('LeagueJoined'),
  payload: z.strictObject({
    ...league,
    decreeId: z.uuid(),
    requestDecreeId: z.uuid(),
    cityId: z.uuid(),
    hegemonCityId: z.uuid(),
  }),
});
/**
 * Sortie : par le décret de départ de la cité (`left`), ou, pour la dernière cité, par la dissolution que ce départ
 * entraîne (`dissolved`), sous le même décret. `hegemonCityId` est l'hégémon après la sortie, nul si la ligue se
 * dissout.
 */
export const leagueLeftSchema = z.strictObject({
  type: z.literal('LeagueLeft'),
  payload: z
    .strictObject({
      ...league,
      decreeId: z.uuid(),
      cityId: z.uuid(),
      reason: z.enum(LEAGUE_EXIT_REASONS),
      hegemonCityId: z.uuid().nullable(),
      dissolved: z.boolean(),
    })
    .refine((payload) => payload.dissolved === (payload.hegemonCityId === null), {
      message: 'a dissolved league, and only it, has no hegemon',
      path: ['hegemonCityId'],
    })
    .refine((payload) => payload.reason === 'left' || payload.dissolved, {
      message: 'a city leaves by dissolution only with its league',
      path: ['reason'],
    }),
});

const oboles = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
/**
 * Dissolution (#738) : la ligue verse tout son trésor (`totalOboles`) aux trésors de ses dernières cités, à parts égales
 * à l'obole inférieure, le reste à l'hégémon s'il en est, sinon à la première d'entre elles par identifiant (tout à
 * l'hégémon sans dernière cité) ; chaque part non nulle une fois, et leur somme est le trésor versé.
 */
export const leagueTreasurySharedSchema = z.strictObject({
  type: z.literal('LeagueTreasuryShared'),
  payload: z
    .strictObject({
      ...league,
      totalOboles: oboles,
      shares: z
        .array(z.strictObject({ cityId: z.uuid(), oboles }))
        .min(1)
        // Les parts vont aux seules dernières cités, cinq au plus (6.5), ou à l'hégémon seul sans dernière cité.
        .max(5),
    })
    .refine(
      (payload) =>
        new Set(payload.shares.map((share) => share.cityId)).size === payload.shares.length,
      {
        message: 'each city once',
        path: ['shares'],
      },
    )
    .refine(
      (payload) =>
        payload.shares.reduce((sum, share) => sum + share.oboles, 0) === payload.totalOboles,
      { message: 'the shares make up the whole treasury', path: ['shares'] },
    ),
});

/**
 * Bulletins comptés : cinq au plus, un par cité membre. Ce plafond recopie celui des membres d'une ligue en base
 * (`league_members_at_most_five`, migration 20261122000500 ; rappelé sur `hegemon_elections.ballots`, migration
 * 20261201001000) et de `league_admit.maxCities` : ils changent ensemble.
 */
const count = z.number().int().min(0).max(5);
/**
 * Dépouillement de l'élection de l'hégémon (#739), sauf pour une ligue dissoute : `cityId` est l'hégémon du mandat qui
 * commence, l'élue (`elected`) ou l'hégémon sortant `previousCityId` gardé par une égalité (`tie`). `votes` : ses voix ;
 * `ballots` : les bulletins comptés, ceux des cités membres au dépouillement, pour une cité membre, cinq au plus.
 * Le vote est secret : l'événement ne dit pas quelle cité a choisi laquelle.
 */
export const hegemonElectedSchema = z.strictObject({
  type: z.literal('HegemonElected'),
  payload: z
    .strictObject({
      ...league,
      electionId: z.uuid(),
      outcome: z.enum(['elected', 'tie']),
      cityId: z.uuid(),
      previousCityId: z.uuid(),
      votes: count,
      ballots: count,
      termStartsAt: z.iso.datetime(),
      termEndsAt: z.iso.datetime(),
    })
    .refine((payload) => payload.votes <= payload.ballots, {
      message: 'the hegemon has at most the ballots cast',
      path: ['votes'],
    })
    .refine(
      (payload) => payload.outcome === 'elected' || payload.cityId === payload.previousCityId,
      {
        message: 'a tie keeps the hegemon',
        path: ['cityId'],
      },
    ),
});
