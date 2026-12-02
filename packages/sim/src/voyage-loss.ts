import { createRng } from './rng';

/**
 * Pertes en mer (docs/specs/04-systemes-gestion.md, 4.6 ; 7.4 ; #730) : calcul pur, en points de base entiers.
 * Un voyage peut perdre toute sa cargaison, jamais son navire. Son risque est fixé au départ, puis le tirage se
 * fait à l'arrivée, par un générateur dont la graine vient du monde et du rang du voyage dans le monde (#1268, #1107) :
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
 * Vrai si le voyage perd sa cargaison. Un seul tirage uniforme parmi 10 000 valeurs, comparé au risque :
 * risque nul, jamais de perte ; risque plein, toujours ; à graine égale, un risque plus fort perd au moins
 * chaque fois qu'un risque plus faible perd. Déterministe : même graine, même risque, même issue.
 * La graine du tirage est propre au voyage, et à sens unique : le moteur la dérive de la graine du monde et du rang
 * du voyage dans le monde (`voyageLossSeed`, HMAC-SHA-256, #1107), si bien qu'aucun autre tirage visible ne la livre.
 */
export function voyageLoss(input: {
  /** Graine du tirage, dérivée par le moteur (`voyageLossSeed`). */
  drawSeed: string;
  riskBps: number;
}): boolean {
  if (!isBps(input.riskBps))
    throw new RangeError(`riskBps must be an integer between 0 and ${BPS}`);
  if (input.drawSeed.length === 0) throw new RangeError('a loss draw needs a seed');
  const draw = createRng(input.drawSeed).int(0, BPS - 1);
  return draw < input.riskBps;
}
