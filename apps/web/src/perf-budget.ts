import type { PerformanceBudget } from '@oikos/config/client';

/** Une entrée du manifeste de construction de Vite (`dist/.vite/manifest.json`). */
export interface ManifestChunk {
  file: string;
  isEntry?: boolean;
  imports?: string[];
  css?: string[];
}
export type Manifest = Record<string, ManifestChunk>;

export interface RouteMeasure {
  route: string;
  files: string[];
  gzipBytes: number;
  /** Vrai si l'écran de la route est un morceau chargé à la demande, après le script d'entrée. */
  lazy: boolean;
  firstDisplayMs: number;
}

/**
 * Fichiers JS et CSS chargés au premier affichage d'une route : le script d'entrée avec ses imports
 * statiques et ses feuilles de style, puis, pour chaque écran de la route qui est un morceau à part, ce
 * morceau avec les siens. Un écran absent du manifeste est dans le script d'entrée.
 */
export function routeFiles(manifest: Manifest, entry: string, screens: string[]) {
  const files = new Set<string>();
  const seen = new Set<string>();
  const visit = (key: string) => {
    const chunk = manifest[key];
    if (!chunk || seen.has(key)) return;
    seen.add(key);
    files.add(chunk.file);
    for (const css of chunk.css ?? []) files.add(css);
    for (const next of chunk.imports ?? []) visit(next);
  };
  visit(entry);
  const eager = new Set(files);
  for (const screen of screens) visit(screen);
  return { files: [...files], lazy: [...files].some((file) => !eager.has(file)) };
}

/**
 * Premier affichage modélisé : mise en place de la connexion, document, script d'entrée et feuilles de
 * style (un aller-retour, le document les annonce), puis l'écran à la demande (un aller-retour de plus),
 * et le transfert de tous les octets au débit du profil. Le temps de calcul du navigateur n'y est pas.
 */
export function firstDisplayMs(
  network: PerformanceBudget['network'],
  gzipBytes: number,
  lazy: boolean,
) {
  const roundTrips = network.connectRoundTrips + 2 + (lazy ? 1 : 0);
  return Math.round(roundTrips * network.rttMs + (gzipBytes * 8) / network.downKbps);
}

export function measureRoutes(
  budget: PerformanceBudget,
  manifest: Manifest,
  gzipSize: (file: string) => number,
  entry = 'index.html',
): RouteMeasure[] {
  return Object.entries(budget.routes).map(([route, { screens }]) => {
    const { files, lazy } = routeFiles(manifest, entry, screens);
    const gzipBytes = [entry === 'index.html' ? 'index.html' : '', ...files]
      .filter(Boolean)
      .reduce((sum, file) => sum + gzipSize(file), 0);
    return {
      route,
      files,
      gzipBytes,
      lazy,
      firstDisplayMs: firstDisplayMs(budget.network, gzipBytes, lazy),
    };
  });
}

/** Les dépassements, un message par route et par budget ; vide si tout tient. */
export function violations(budget: PerformanceBudget, measures: RouteMeasure[]) {
  return measures.flatMap((measure) => {
    const max = budget.routes[measure.route]?.maxGzipKb ?? 0;
    const out: string[] = [];
    if (measure.gzipBytes > max * 1000)
      out.push(
        `${measure.route} : ${(measure.gzipBytes / 1000).toFixed(1)} ko gzip, budget ${max} ko`,
      );
    if (measure.firstDisplayMs > budget.firstDisplayMs)
      out.push(
        `${measure.route} : premier affichage ${measure.firstDisplayMs} ms en 4G simulée, budget ${budget.firstDisplayMs} ms`,
      );
    return out;
  });
}
