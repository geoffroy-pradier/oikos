import type { CloseStep } from './close';
import { bankInterest } from './steps/bank-interest';
import { archonHonor } from './steps/archon-honor';
import { archonOpening } from './steps/archon-opening';
import { archonTally } from './steps/archon-tally';
import { citizenship } from './steps/citizenship';
import { conflictDecrees } from './steps/conflict-decrees';
import { conflictHonorLocks, conflictResolution } from './steps/conflict-resolution';
import { decreeApplication } from './steps/decree-application';
import { decreeSpending } from './steps/decree-spending';
import { decreeTally } from './steps/decree-tally';
import { favorDecay } from './steps/favor-decay';
import { gamesStanding } from './steps/games-standing';
import { hegemonOpening } from './steps/hegemon-opening';
import { hegemonTally } from './steps/hegemon-tally';
import { hubrisGauge } from './steps/hubris-gauge';
import { laborMarket } from './steps/labor-market';
import { leagueDecrees } from './steps/league-decrees';
import { leaseRent } from './steps/lease-rent';
import { liturgyAssignment } from './steps/liturgy-assignment';
import { merchantPlanning } from './steps/merchant-planning';
import { liturgyEvasion, liturgyLevy } from './steps/liturgy-settlement';
import { loanCollection, loanDefaultLocks } from './steps/loan-collection';
import { nemesis } from './steps/nemesis';
import { npcHouseRetreatStep } from './steps/npc-house-retreat';
import { npcHouseSurplusStep } from './steps/npc-house-surplus';
import { npcHouses } from './steps/npc-houses';
import { npcPopulation } from './steps/npc-population';
import { npcPublicIncome } from './steps/npc-public-income';
import { loanDueNotices, votingOpenings } from './steps/notification-sources';
import { olympicGames } from './steps/olympic-games';
import { ostracismOpening } from './steps/ostracism-opening';
import { ostracismTally } from './steps/ostracism-tally';
import { propertyWear } from './steps/property-wear';
import { siteUpkeep } from './steps/site-upkeep';
import { worldEventPlanning } from './steps/world-event-planning';

/**
 * Étapes de la clôture quotidienne, dans l'ordre : la citoyenneté des métèques, le dépouillement des ostracismes
 * (6.4, #722), qui écarte l'ostracisé de l'élection dépouillée ensuite et lui fait quitter sa charge, le
 * dépouillement des élections de l'archonte (6.2), la Timè des mandats finis (4.1, #704), qui ne prend que les
 * verrous de la Timè, l'ouverture des élections suivantes, le dépouillement des décrets (6.3), l'ouverture du vote
 * des ostracismes adoptés, les décrets de ligue adoptés (6.5, #737), sans monnaie ni stock, qui ne verrouillent que
 * leurs décrets et leurs ligues, le dépouillement puis l'ouverture des élections de l'hégémon (6.5, #739), qui
 * comptent les membres que ces décrets laissent, sans monnaie ni stock, l'annonce des votes ouverts et des prêts qui
 * échoient bientôt (#759), qui n'écrit que ses événements, la population des PNJ,
 * qui ne retient que ses propres lignes, la planification des événements du monde (7.3, #267), qui n'écrit que
 * les siens, sans autre verrou que celui de la clôture du monde, la planification des escales des marchands PNJ
 * (8.1, #744), de même, le classement provisoire des Jeux (6.6, #1270), de même, qui lit les scores du monde avant tout
 * ce qui prend l'agora et ne retient donc pas les ordres, la jauge d'Hybris (7.2, #734), qui n'écrit que ses
 * jauges, sous ce même verrou, la désignation des liturgies (6.4, #719), qui lit
 * la fortune des maisons avant que la clôture ne touche la monnaie, sans autre verrou non plus, la dérobade aux
 * liturgies échues (#720), qui prend les Timè de leurs maisons puis les verrouille avant les Charis et l'agora, dans
 * l'ordre de `liturgy.perform`, les Timè des maisons dont un prêt du temple échoit (5.4, #725), dans le même ordre, celles
 * des contributeurs des conflits que la clôture peut résoudre (6.5, #742), de même, le
 * déclin de la Charis (7.1, #265),
 * l'application des décrets de taux (5.6, #262), le règlement des
 * décrets de dépense (5.5, #263), les conflits (6.5, #741), qui prennent le même verrou d'agora et ne touchent ni
 * monnaie ni stock, leur résolution (#742), qui verse le tribut entre trésors de cités sous ce même verrou et crédite
 * la Timè de leurs contributeurs, les loyers des baux (4.5, #257), l'échéance des prêts du temple (#725), qui
 * prélève ce que les loyers laissent et fait passer en défaut un prêt qui reste dû, l'intérêt des dépôts (5.4, #727),
 * sous l'agora qu'elle tient déjà, sans
 * toucher la monnaie, la vétusté des biens immobiliers (4.5), le retrait des maisons PNJ devant
 * les joueurs (8.3, #717), les présages et les sanctions de Némésis (7.2, #735), qui prennent sur ce qui reste, sous
 * les verrous de l'entretien, avant que le marché du travail compte les ateliers, le marché du travail du jour (4.4,
 * #258), la fondation des maisons PNJ de secours (8.3,
 * #715), le revenu public des PNJ (5.5, #632), leur surplus (8.3, #716), les Jeux de l'Olympiade (6.6, #748), dont les
 * récompenses entrent aux trésoreries avant l'entretien, sous ses verrous, l'entretien, puis le prélèvement d'office des
 * liturgies échues (#720), sur ce qui reste (#1029).
 * Les maisons PNJ ne touchent que leur robinet et la maison qu'elles fondent, sans verrou d'agora : leurs sites,
 * créés après l'instant de la clôture, n'entrent ni dans le marché du travail ni dans l'entretien du jour.
 * Leur retrait et leur surplus prennent les verrous de l'entretien, dans son ordre, et leur puits avant les
 * trésoreries : l'entretien qui les suit paie avec ce qui reste sous le plafond. Le retrait passe avant le marché du
 * travail : un site fermé ce jour n'emploie ni ne doit rien, et le prix de l'hébergement ne compte pas ses travailleurs.
 * Le revenu public n'est ici qu'un secours : le moteur jouant les ticks avant les clôtures, le premier tick du jour
 * l'a presque toujours versé (sur la population de la veille). S'il ne l'a pas fait, la clôture le verse sur la
 * population du jour, avec les verrous de l'entretien, avant lui : l'agora, les puits, puis les bourses des PNJ.
 * Les décrets de taux s'appliquent avant tout ce qui taxe ou paie, sous le verrou de l'agora, qu'ils ne
 * prennent qu'avec un décret à appliquer : placés juste avant les loyers, qui le prennent de toute façon.
 * Les dépenses des décrets, qui ne touchent que les trésors des cités et leurs puits, prennent les mêmes
 * verrous dans le même ordre, et seulement avec un décret à régler.
 * Le déclin de la Charis ne touche ni monnaie ni bien et ne prend pas l'agora : il verrouille les Charis du
 * monde, qu'une offrande verrouille avant l'agora (`temple.makeOffering`).
 * Les loyers sont les premiers à toucher la monnaie des maisons : avant l'entretien, qui se paie avec ce qu'il reste,
 * et avant ce qui lira les baux du jour (logement des travailleurs, #258). Les étapes d'avant ne touchent
 * ni monnaie ni bien : placées après elles, les loyers ne leur font pas tenir le verrou de l'agora.
 * Le marché du travail fixe le salaire et le prix de l'hébergement que l'entretien prélève : il lit les
 * logements après la fin des baux impayés et la vétusté du jour, et ne touche ni monnaie ni bien.
 * L'entretien est l'avant-dernière : il tient le verrou des appariements du monde, le puits et les
 * trésoreries jusqu'à la validation de la clôture, et tout ce qui s'exécuterait après lui allongerait
 * l'attente des ordres, des récoltes et des relances. La vétusté prend ce verrou juste avant lui, pour
 * verrouiller les biens sous lui.
 * Seul le prélèvement d'office des liturgies le suit (#1029) : un dû non couvert ne vide plus la trésorerie avant
 * l'entretien, les salaires ni l'échéance d'un prêt, et ne prend que ce qu'ils laissent.
 * Il ne joue que les jours où une liturgie échoit, quelques maisons par cité et par saison, sous des verrous que la
 * clôture tient déjà (agora, puits de l'entretien), et n'allonge guère l'attente.
 */
export const CLOSE_STEPS: readonly CloseStep[] = [
  citizenship,
  ostracismTally,
  archonTally,
  archonHonor,
  archonOpening,
  decreeTally,
  ostracismOpening,
  leagueDecrees,
  hegemonTally,
  hegemonOpening,
  votingOpenings,
  loanDueNotices,
  npcPopulation,
  worldEventPlanning,
  merchantPlanning,
  gamesStanding,
  hubrisGauge,
  liturgyAssignment,
  liturgyEvasion,
  loanDefaultLocks,
  conflictHonorLocks,
  favorDecay,
  decreeApplication,
  decreeSpending,
  conflictDecrees,
  conflictResolution,
  leaseRent,
  loanCollection,
  bankInterest,
  propertyWear,
  npcHouseRetreatStep,
  nemesis,
  laborMarket,
  npcHouses,
  npcPublicIncome,
  npcHouseSurplusStep,
  olympicGames,
  siteUpkeep,
  liturgyLevy,
];
