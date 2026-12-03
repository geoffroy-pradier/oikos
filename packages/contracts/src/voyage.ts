import { z } from 'zod';

const goodId = z.string().regex(/^[a-z][a-z0-9_]{1,31}$/);
const oboles = z.number().int().nonnegative();
/**
 * Identifiant d'une commande de départ, rendu en minuscules (#1152) : la commande compare les navires du convoi en
 * texte, et une majuscule y ferait d'un même navire un autre, que seule la base arrêterait.
 */
const id = z.uuid().toLowerCase();

/** Une ligne de cargaison : un bien et sa quantité, en unités entières positives. */
export const cargoLineSchema = z.strictObject({
  goodId,
  quantity: z.number().int().positive().max(1_000_000),
});

/** Une cargaison : chaque bien au plus une fois. Vide : le navire part sur lest. */
export const cargoSchema = z
  .array(cargoLineSchema)
  .max(50)
  .refine((cargo) => new Set(cargo.map((line) => line.goodId)).size === cargo.length, {
    message: 'each good appears once',
  });

/**
 * Commande `voyage.depart` (docs/specs/04-systemes-gestion.md, 4.6) : un navire de la maison, à quai dans
 * la cité de départ, part vers la cité d'arrivée avec une cargaison prise dans le stock libre de la maison
 * dans la cité de départ.
 */
const voyageDepartFields = z.strictObject({
  shipId: id,
  /** Cité où le joueur voit le navire à quai : un navire ailleurs est refusé (`SHIP_NOT_IN_CITY`). */
  fromCityId: id,
  toCityId: id,
  cargo: cargoSchema,
  /**
   * Galères d'escorte de la maison (#740), à quai dans la même cité, chacune une fois, sans le navire escorté :
   * elles partent et arrivent avec lui, sans cargaison. Absent (clients antérieurs) ou vide : aucune escorte.
   * Comparées au navire escorté et entre elles après passage en minuscules (#1152).
   */
  escortShipIds: z.array(id).max(20).optional(),
  /**
   * Coût que le joueur a vu, en oboles : provisions plus droit de port, de tout le convoi. Un autre coût en vigueur est
   * refusé (`PRICE_CHANGED`), pas prélevé. Obligatoire : aucun client antérieur ne l'omet.
   */
  expectedCostOboles: oboles,
  /**
   * Prêt maritime (#731) : l'offre reçue d'une banque, garantie par ce voyage (ce navire, de cette cité à celle-ci), et
   * les conditions que le joueur a vues (`my_loan_offers`). Le départ l'accepte et verse le principal, qui compte pour
   * payer le départ. Absent : aucun prêt.
   */
  bottomryLoan: z
    .strictObject({
      offerId: id,
      principal: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
      rateBps: z.number().int().min(0).max(1_000_000),
      termDays: z.number().int().min(1).max(366),
    })
    .optional(),
});
export const voyageDepartInputSchema = voyageDepartFields.refine(
  ({ shipId, escortShipIds = [] }) =>
    new Set([shipId, ...escortShipIds]).size === escortShipIds.length + 1,
  { message: 'each ship of a convoy appears once', path: ['escortShipIds'] },
);
export type VoyageDepartInput = z.infer<typeof voyageDepartInputSchema>;

/** Voyage de chaque galère d'escorte (#740), dans l'ordre de la commande ; absent sans escorte. */
const escorts = z.array(z.strictObject({ voyageId: z.uuid(), shipId: z.uuid() })).optional();

/** Vent favorable consommé par le départ (7.1, #266) : les secondes qu'il retire au trajet ; absent sans lui. */
const fairWind = z
  .strictObject({
    graceUseId: z.uuid(),
    graceId: z.string(),
    savedSeconds: z.number().int().positive(),
  })
  .optional();

export const voyageDepartOutputSchema = z.object({
  voyageId: z.uuid(),
  shipId: z.uuid(),
  fromCityId: z.uuid(),
  toCityId: z.uuid(),
  departedAt: z.iso.datetime(),
  /** Arrivée prévue : le départ plus la durée du trajet, celle du plus lent du convoi. */
  arrivesAt: z.iso.datetime(),
  cargo: z.array(cargoLineSchema),
  /** Provisions payées, en oboles (détruites), de tout le convoi. */
  provisionsOboles: oboles,
  /** Droit de port de la cité d'arrivée payé, en oboles, de tout le convoi. */
  portDuesOboles: oboles,
  /** Ce que la maison a payé : provisions plus droit de port. */
  costOboles: oboles,
  escorts,
  fairWind,
  /**
   * Risque de perte de la cargaison fixé au départ (#730), en points de base. Absent d'une réponse rejouée d'un
   * départ antérieur aux pertes en mer.
   */
  lossRiskBps: z.number().int().min(0).max(10_000).optional(),
  /**
   * Prêt maritime accepté par ce départ (#731) : principal versé, intérêt fixé (la prime), reste dû et échéance. Absent
   * sans prêt.
   */
  bottomryLoan: z
    .strictObject({
      loanId: z.uuid(),
      offerId: z.uuid(),
      bankId: z.uuid(),
      principal: z.number().int().min(1),
      interest: oboles,
      outstanding: z.number().int().min(1),
      dueDay: z.number().int().nonnegative(),
      dueAt: z.iso.datetime(),
    })
    .optional(),
});
export type VoyageDepartOutput = z.infer<typeof voyageDepartOutputSchema>;

export const VOYAGE_DEPART_ERROR_CODES = [
  /** Navire inexistant ou d'une autre maison, indiscernables. */
  'SHIP_NOT_FOUND',
  /** Le navire est en mer : il n'a pas de cité de départ. */
  'SHIP_AT_SEA',
  /** Le navire est à quai ailleurs que dans la cité de départ annoncée. */
  'SHIP_NOT_IN_CITY',
  /** Une galère d'escorte inexistante ou d'une autre maison, indiscernables (#740). */
  'ESCORT_NOT_FOUND',
  /** Une galère d'escorte n'est pas à quai, armée, dans la cité de départ. */
  'ESCORT_NOT_READY',
  /** Une escorte n'est pas une galère (classe sans cargaison) de la configuration en vigueur. */
  'ESCORT_NOT_GALLEY',
  /** Le navire est désarmé, entretien impayé, jusqu'à une clôture qui le paie. */
  'SHIP_LAID_UP',
  /** Sa classe n'est plus dans la configuration en vigueur : ni capacité, ni vitesse. */
  'SHIP_CLASS_RETIRED',
  /** Cité d'arrivée inconnue de ce monde. */
  'CITY_NOT_FOUND',
  /** Aucune route de la configuration en vigueur ne relie les deux cités. */
  'NO_ROUTE',
  /** Un blocus en cours oppose les deux cités (6.5, #741) : aucun départ entre les deux camps. */
  'ROUTE_BLOCKADED',
  /** Un navire du convoi est une galère engagée dans un conflit en cours (6.5, #742) : elle reste à quai jusqu'à sa fin. */
  'SHIP_ENGAGED',
  /** Un bien de la cargaison est inconnu de la configuration. */
  'GOOD_NOT_FOUND',
  /** La cargaison dépasse la capacité du navire, tous biens confondus. */
  'CARGO_OVER_CAPACITY',
  /** Le stock libre de la maison dans la cité de départ (hors ventes en attente) ne couvre pas un bien. */
  'INSUFFICIENT_STOCK',
  'INSUFFICIENT_FUNDS',
  /** Le coût en vigueur n'est pas celui que le client a envoyé : rien n'est payé ni chargé. */
  'PRICE_CHANGED',
  /** Prêt maritime (#731) : aucune offre reçue par la maison ne porte cet identifiant. */
  'LOAN_OFFER_NOT_FOUND',
  /** L'offre est retirée, ou déjà acceptée. */
  'LOAN_OFFER_CLOSED',
  /** Les conditions de l'offre ne sont pas celles que le client a envoyées. */
  'LOAN_TERMS_CHANGED',
  /** L'offre n'est pas garantie par ce voyage : autre garantie, autre navire ou autre route. */
  'LOAN_NOT_FOR_VOYAGE',
  /** La configuration en vigueur n'a pas de section `banks` : aucune banque ne prête. */
  'BANKS_CLOSED',
  /** La maison porte une marque de déshonneur (#725) : elle n'emprunte pas. */
  'DISHONORED',
  /** Le coffre, moins le principal, passerait sous la réserve exigée ; le message donne ce que la banque peut prêter. */
  'RESERVE_SHORT',
] as const;
export type VoyageDepartErrorCode = (typeof VOYAGE_DEPART_ERROR_CODES)[number];

export const voyageDepartedSchema = z.strictObject({
  type: z.literal('VoyageDeparted'),
  payload: z
    .strictObject({
      voyageId: z.uuid(),
      shipId: z.uuid(),
      houseId: z.uuid(),
      fromCityId: z.uuid(),
      toCityId: z.uuid(),
      departedAt: z.iso.datetime(),
      arrivesAt: z.iso.datetime(),
      cargo: z.array(cargoLineSchema),
      provisionsOboles: oboles,
      /** Droit de port, de tout le convoi : le tout, sa part détruite et celle du trésor de la cité d'arrivée. */
      portDues: z
        .strictObject({ oboles, burned: oboles, treasury: oboles })
        .refine((dues) => dues.oboles === dues.burned + dues.treasury, {
          message: 'port dues parts must add up',
        }),
      /** Tempête de la route au départ (7.4, #267) : le retard qu'elle ajoute au trajet ; absente sans retard. */
      storm: z
        .strictObject({ eventId: z.uuid(), delaySeconds: z.number().int().positive() })
        .optional(),
      /**
       * Guerre de course en cours entre les deux cités au départ (6.5, #741) : le retard qu'elle ajoute au trajet, comme
       * une tempête de son ampleur, sans perte ; absente sans retard.
       */
      privateering: z
        .strictObject({ conflictId: z.uuid(), delaySeconds: z.number().int().positive() })
        .optional(),
      fairWind,
      /**
       * Risque de perte de la cargaison fixé au départ (4.6, #730), en points de base : celui de la route, majoré
       * pendant une tempête, réduit par l'escorte (#740). Absent des départs antérieurs aux pertes en mer, qui n'en
       * ont pas.
       */
      lossRiskBps: z.number().int().min(0).max(10_000).optional(),
      escorts,
    })
    .refine((payload) => payload.fromCityId !== payload.toCityId, {
      message: 'a voyage links two different cities',
    }),
});

/**
 * Arrivée d'un voyage, jouée par le moteur (4.6, #253) : au premier tick qui commence à son échéance ou
 * après, la cargaison passe de l'extrémité `in_transit` au stock de la maison dans la cité d'arrivée et
 * le navire y est à quai. `arrivedAt` est l'instant de ce tick, jamais avant l'arrivée prévue.
 */
export const voyageArrivedSchema = z.strictObject({
  type: z.literal('VoyageArrived'),
  payload: z
    .strictObject({
      voyageId: z.uuid(),
      shipId: z.uuid(),
      houseId: z.uuid(),
      fromCityId: z.uuid(),
      toCityId: z.uuid(),
      /** Arrivée prévue au départ. */
      arrivesAt: z.iso.datetime(),
      /** Instant du tick qui a déchargé le voyage. */
      arrivedAt: z.iso.datetime(),
      /**
       * Ce qui a été déchargé : exactement ce qui avait été chargé. Vide pour un navire sur lest, et pour une
       * cargaison perdue en mer (#730), que dit alors `CargoLostAtSea`.
       */
      cargo: z.array(cargoLineSchema),
    })
    .refine((payload) => payload.fromCityId !== payload.toCityId, {
      message: 'a voyage links two different cities',
    })
    .refine((payload) => Date.parse(payload.arrivedAt) >= Date.parse(payload.arrivesAt), {
      message: 'a voyage does not arrive before it is due',
    }),
});

/**
 * Perte de la cargaison d'un voyage à son arrivée (4.6, #730), tirée par le moteur au risque fixé au départ : toute
 * la cargaison passe de l'extrémité `in_transit` au puits `lost_at_sea`, le navire accoste à vide. Émis au même tick
 * que le `VoyageArrived` du voyage, après lui ; jamais pour un navire sur lest.
 */
export const cargoLostAtSeaSchema = z.strictObject({
  type: z.literal('CargoLostAtSea'),
  payload: z
    .strictObject({
      voyageId: z.uuid(),
      shipId: z.uuid(),
      houseId: z.uuid(),
      fromCityId: z.uuid(),
      toCityId: z.uuid(),
      /** Instant du tick qui a joué l'arrivée. */
      arrivedAt: z.iso.datetime(),
      /** Risque fixé au départ, en points de base : jamais nul pour une perte. */
      lossRiskBps: z.number().int().min(1).max(10_000),
      /** Toute la cargaison chargée, perdue. */
      cargo: cargoSchema.refine((cargo) => cargo.length > 0, {
        message: 'a lost cargo is not empty',
      }),
    })
    .refine((payload) => payload.fromCityId !== payload.toCityId, {
      message: 'a voyage links two different cities',
    }),
});
