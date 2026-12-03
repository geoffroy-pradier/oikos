/*
 * Seuils et dimensions du banc de charge de l'API (#1481, docs/specs/14-infrastructure.md 14.1). Ce ne sont pas des
 * constantes d'équilibrage du jeu (règle 1) mais des garde-fous d'ingénierie du banc : ils sont écrits à la main ici,
 * et le banc échoue au-dessus. Ils valent pour la machine du job `load` (un runner `ubuntu-latest`, Supabase local) :
 * le serveur réel est l'objet de #1497.
 */
export interface LoadThresholds {
  /** Durée de réponse maximale du 95e centile de toutes les commandes, en millisecondes. */
  p95Ms: number;
  /** Durée de réponse maximale du 99e centile, en millisecondes. */
  p99Ms: number;
  /** Part maximale des commandes en erreur technique (hors refus métier), entre 0 et 1. Nulle : aucune erreur. */
  maxErrorRate: number;
  /**
   * Part minimale des commandes réussies, entre 0 et 1 : un banc où presque tout est refusé (stock, fonds, scrutin
   * fermé) ne mesurerait que des refus rapides, et passerait sans rien prouver.
   */
  minOkRate: number;
}

export const LOAD_THRESHOLDS: LoadThresholds = {
  p95Ms: 750,
  p99Ms: 1500,
  maxErrorRate: 0,
  minOkRate: 0.5,
};

/** Dimensions du banc : nombre de joueurs simulés, tous en même temps, et de tours d'actions de chacun. */
export interface LoadProfile {
  players: number;
  rounds: number;
  /** Pause moyenne d'un joueur entre deux commandes, en millisecondes : un joueur lit son écran avant d'agir. */
  thinkMs: number;
}

/** Profil complet de la CI manuelle : 5 000 joueurs actifs par jour, soit peu de joueurs en même temps (14.1). */
export const DEFAULT_PROFILE: LoadProfile = { players: 100, rounds: 30, thinkMs: 1000 };

/** Profil lu de `LOAD_PLAYERS`, `LOAD_ROUNDS` (entiers positifs) et `LOAD_THINK_MS`, à défaut `DEFAULT_PROFILE`. */
export function profileFromEnv(env: Record<string, string | undefined>): LoadProfile {
  const read = (name: string, fallback: number, min = 1) => {
    const raw = env[name];
    if (raw === undefined || raw === '') return fallback;
    const value = Number(raw);
    if (!Number.isInteger(value) || value < min)
      throw new Error(`${name} doit être un entier >= ${min}`);
    return value;
  };
  return {
    players: read('LOAD_PLAYERS', DEFAULT_PROFILE.players),
    rounds: read('LOAD_ROUNDS', DEFAULT_PROFILE.rounds),
    thinkMs: read('LOAD_THINK_MS', DEFAULT_PROFILE.thinkMs, 0),
  };
}
