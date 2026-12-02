import { createRng } from './rng';

/**
 * Pertes en mer (docs/specs/04-systemes-gestion.md, 4.6 ; 7.4 ; #730) : calcul pur, en points de base entiers.
 * Un voyage peut perdre toute sa cargaison, jamais son navire. Son risque est fixé au départ, puis le tirage se
 * fait à l'arrivée, par un générateur dont la graine vient du monde et du rang du voyage dans le monde (#1268) :
 * rejouable, le même à graine et déroulé égaux, et caché jusque-là, car les joueurs ne lisent pas la graine du monde.
 */
const BPS = 10_000;

const isBps = (value: number) => Number.isSafeInteger(value) && value >= 0 && value <= BPS;

/**
 * Risque de perte d'un voyage, fixé au départ : celui de la route, plus sa majoration si une tempête de la route
 * est en cours au départ (une tempête qui commence en mer ne le change pas, comme pour la durée), borné à 10 000.
 * L'escorte (#740) le réduit ensuite de sa réduction, en points de base du risque, arrondi au point supérieur :
 * ⌈risque × (10 000 − réduction) ÷ 10 000⌉. Seule une réduction de 10 000 annule un risque non nul.
 */
export function voyageLossRiskBps(rule: {
  routeRiskBps: number;
  stormRiskBps: number;
  storm: boolean;
  /** Réduction de la meilleure galère du convoi (`convoyLossRiskReductionBps`) ; absente, nulle. */
  escortReductionBps?: number;
}): number {
  const reduction = rule.escortReductionBps ?? 0;
  if (!isBps(rule.routeRiskBps) || !isBps(rule.stormRiskBps) || !isBps(reduction))
    throw new RangeError(`loss risks must be integers between 0 and ${BPS}`);
  const risk = Math.min(BPS, rule.routeRiskBps + (rule.storm ? rule.stormRiskBps : 0));
  return Math.ceil((risk * (BPS - reduction)) / BPS);
}

/**
 * Réduction du risque d'un convoi (#740) : celle de son meilleur navire, en points de base ; les autres ne
 * s'ajoutent pas. Nulle sans escorte.
 */
export function convoyLossRiskReductionBps(reductions: readonly number[]): number {
  if (!reductions.every(isBps))
    throw new RangeError(`reductions must be integers between 0 and ${BPS}`);
  return Math.max(0, ...reductions);
}

/**
 * Graine du tirage d'un voyage : celle du monde, puis le rang du voyage dans le monde (`voyages.world_rank`, 1 pour
 * le premier départ). Ce n'est plus l'identifiant du voyage (#1268), un UUID que la graine ne fixe pas : deux parties
 * de même graine et de même déroulé divergeaient dès une cargaison perdue.
 */
export const voyageLossSeed = (worldSeed: string, worldRank: number) =>
  `${worldSeed}:voyage-loss:${worldRank}`;

/**
 * Vrai si le voyage perd sa cargaison. Un seul tirage uniforme parmi 10 000 valeurs, comparé au risque :
 * risque nul, jamais de perte ; risque plein, toujours ; à graine égale, un risque plus fort perd au moins
 * chaque fois qu'un risque plus faible perd. Déterministe : même graine, même rang, même risque, même issue.
 */
export function voyageLoss(input: {
  worldSeed: string;
  /** Rang du voyage dans son monde, entier à partir de 1, posé par la base au départ. */
  worldRank: number;
  riskBps: number;
}): boolean {
  if (!isBps(input.riskBps))
    throw new RangeError(`riskBps must be an integer between 0 and ${BPS}`);
  if (input.worldSeed.length === 0) throw new RangeError('a loss draw needs a world seed');
  if (!Number.isSafeInteger(input.worldRank) || input.worldRank < 1)
    throw new RangeError('a loss draw needs the rank of the voyage in its world, from 1');
  const draw = createRng(voyageLossSeed(input.worldSeed, input.worldRank)).int(0, BPS - 1);
  return draw < input.riskBps;
}
