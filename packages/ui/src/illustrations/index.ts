/**
 * Illustrations d'OIKOS (ADR 0011) : SVG dessinés à la main dans le dépôt, sans image matricielle ni
 * source externe, colorés par `currentColor` et les jetons de `theme.css`. Décoratives par défaut ;
 * un `label` leur donne un nom accessible.
 */
export type { IllustrationProps } from './svg';
export { GOOD_ICON_IDS, GOOD_TIER_IDS, GoodIcon, type GoodIconProps } from './goods';
export { GOD_EMBLEM_IDS, GodEmblem, type GodEmblemProps } from './gods';
export { CITY_VIGNETTE_IDS, CityVignette } from './cities';
export {
  EMPTY_ILLUSTRATION_IDS,
  EmptyIllustration,
  type EmptyKind,
  OlympusScene,
  WelcomeScene,
} from './scenes';
export { Archipelago, ARCHIPELAGO_HEIGHT, ARCHIPELAGO_WIDTH } from './archipelago';
export {
  COSMETIC_EMBLEM_IDS,
  COSMETIC_FRAME_IDS,
  CosmeticEmblem,
  CosmeticFrame,
  type CosmeticProps,
} from './cosmetics';
