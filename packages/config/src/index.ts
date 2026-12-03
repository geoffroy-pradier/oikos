/** Schémas et valeurs d'équilibrage. Aucune constante d'équilibrage ne vit ailleurs que dans ce paquet. */
import initial from './values/initial.json' with { type: 'json' };

export * from './age';
export * from './banks';
export * from './conflicts';
export * from './decrees';
export * from './games';
export * from './graces';
export * from './honor';
export * from './hubris';
export * from './indicators';
export * from './leagues';
export * from './liturgies';
export * from './merchants';
export * from './moderation';
export * from './notifications';
export * from './npc-houses';
export * from './olympe';
export * from './oracle';
export * from './schema';
export * from './cosmetics';
export * from './shop';
export * from './stewards';
export * from './store';
export * from './temple-treasury';
export * from './validate';
export * from './world-events';

/** Jeu de valeurs initial (phase 1 : une cité, 15 biens). À valider par `validateConfig` avant usage. */
export const INITIAL_CONFIG: unknown = initial;
