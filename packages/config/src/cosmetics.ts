/**
 * Cosmétiques de la boutique (docs/specs/09-monetisation.md ; ADR 0011 ; #753) : des blasons et des cadres de profil,
 * dessinés en SVG dans le dépôt, sans aucun effet de jeu. Chacun est un droit de la liste fermée (`SHOP_ENTITLEMENTS`)
 * et occupe un emplacement : une maison en porte au plus un par emplacement. Ce sont des noms de dessins, pas des
 * valeurs d'équilibrage ; la base reprend la liste (`entitlements_entitlement`, `house_cosmetics_blazon`,
 * `house_cosmetics_frame`).
 */
export const COSMETIC_SLOTS = ['blazon', 'frame'] as const;
export type CosmeticSlot = (typeof COSMETIC_SLOTS)[number];

export const COSMETIC_IDS = ['blazon_star', 'blazon_lyre', 'frame_laurel', 'frame_gilded'] as const;
export type Cosmetic = (typeof COSMETIC_IDS)[number];

/** Emplacement de chaque cosmétique : un blason d'apparat remplace le blason, un cadre l'entoure. */
export const COSMETIC_SLOT: Readonly<Record<Cosmetic, CosmeticSlot>> = {
  blazon_star: 'blazon',
  blazon_lyre: 'blazon',
  frame_laurel: 'frame',
  frame_gilded: 'frame',
};

export const isCosmetic = (value: string): value is Cosmetic =>
  (COSMETIC_IDS as readonly string[]).includes(value);
