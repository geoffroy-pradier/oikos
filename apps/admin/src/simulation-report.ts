import {
  SIMULATION_INDICATOR_GROUPS,
  type SimulationIndicatorGroup,
  type SimulationReport,
} from '@oikos/contracts';

/**
 * Rapport d'une simulation (15.1, 15.2 ; #762) mis en lignes pour l'écran : rien n'y est décidé, chaque chiffre est
 * celui que le banc a mesuré. Les indicateurs sont à plat (`groupe/cité/clé`) ; ce module les range par groupe.
 */

/** Forme d'un chiffre : `percent` et `ratio` sont en points de base (inflation, couverture, Gini), `count` en entiers. */
export type IndicatorUnit = 'count' | 'percent' | 'ratio';
export const GROUP_UNITS = {
  inflation: 'percent',
  supply: 'count',
  flow: 'count',
  coverage: 'percent',
  population: 'count',
  margin: 'count',
  gini: 'ratio',
} as const satisfies Record<SimulationIndicatorGroup, IndicatorUnit>;

export interface IndicatorRow {
  /** Nom entier (`cité/clé`), unique dans son groupe. */
  name: string;
  /** Portée : une cité, ou `world` pour le monde. */
  scope: string;
  /** Reste du nom : système, filière, classe, ou `first` et `last` (Gini). */
  key: string;
  reference: number | null;
  candidate: number | null;
  /** Écart absolu et écart en pourcentage de la référence, rendus par le banc (nuls quand un côté manque). */
  delta: number | null;
  deltaPercent: number | null;
}
export interface IndicatorGroup {
  group: SimulationIndicatorGroup;
  /** Toutes les lignes du groupe : celles du tableau. */
  rows: IndicatorRow[];
  /**
   * Lignes du graphique : celles du monde quand le groupe en a (masse, robinets et puits, marges, Gini), pour que
   * le dessin reste lisible ; sinon toutes. Une ligne sans valeur d'aucun côté n'a rien à dessiner.
   */
  charted: IndicatorRow[];
}

/** Les groupes non vides du rapport, dans l'ordre du banc. */
export function reportGroups(report: SimulationReport): IndicatorGroup[] {
  const names = new Set([...Object.keys(report.reference), ...Object.keys(report.candidate)]);
  return SIMULATION_INDICATOR_GROUPS.flatMap((group) => {
    const rows = [...names]
      .filter((name) => name.startsWith(`${group}/`))
      .toSorted((a, b) => a.localeCompare(b))
      .map((full): IndicatorRow => {
        const name = full.slice(group.length + 1);
        const [scope = '', ...rest] = name.split('/');
        return {
          name,
          scope,
          key: rest.join('/'),
          reference: report.reference[full] ?? null,
          candidate: report.candidate[full] ?? null,
          delta: report.deltas[full] ?? null,
          deltaPercent: report.deltaPercents[full] ?? null,
        };
      });
    if (rows.length === 0) return [];
    const valued = rows.filter((row) => row.reference !== null || row.candidate !== null);
    const world = valued.filter((row) => row.scope === 'world');
    return [{ group, rows, charted: world.length > 0 ? world : valued }];
  });
}

/**
 * Étendue commune des barres d'un graphique, zéro compris : une valeur négative (net d'un puits, marge) descend
 * à gauche de la ligne du zéro. `at` rend la position d'une valeur en pourcentage de la largeur.
 */
export function barScale(rows: readonly IndicatorRow[]) {
  const values = rows.flatMap((row) => [row.reference, row.candidate]).filter((v) => v !== null);
  const [low, high] = [Math.min(0, ...values), Math.max(0, ...values)];
  const span = high - low || 1;
  const at = (value: number) => ((value - low) / span) * 100;
  /** Barre d'une valeur : de la ligne du zéro à la valeur, en pourcentages de la largeur. */
  const bar = (value: number) => {
    const [from, to] = [at(0), at(value)];
    return { left: Math.min(from, to), width: Math.abs(to - from) };
  };
  return { zero: at(0), bar };
}
