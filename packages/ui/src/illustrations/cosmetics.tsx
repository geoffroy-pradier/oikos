import { circle as o, drawing, ellipse, Svg, type IllustrationProps } from './svg';

/** Point d'un cercle de centre (c, c), de rayon `r`, à `deg` degrés (0 : en haut, sens horaire). */
const at = (c: number, r: number, deg: number) => {
  const rad = (deg * Math.PI) / 180;
  return [c + r * Math.sin(rad), c - r * Math.cos(rad)] as const;
};
const fixed = (n: number) => Number(n.toFixed(2));

/** Étoile à seize rais autour d'un disque, sur une grille de 24. */
const star = Array.from({ length: 16 }, (_, i) => {
  const [deg, half] = [i * 22.5, 8];
  const [[x1, y1], [x2, y2], [x3, y3]] = [
    at(12, 3.6, deg - half),
    at(12, 10.5, deg),
    at(12, 3.6, deg + half),
  ];
  return `M${fixed(x1)} ${fixed(y1)}L${fixed(x2)} ${fixed(y2)}L${fixed(x3)} ${fixed(y3)}Z`;
}).join('');

/**
 * Emblèmes des blasons d'apparat (#753), sur une grille de 24, posés à la place de l'emblème de la fondation, sur le
 * bouclier et la couleur de la maison : dessinés de la couleur du trait et de l'accent décoratif (codes : `svg.tsx`).
 */
const EMBLEMS: Record<string, string> = {
  // L'étoile à seize rais.
  blazon_star: `
    I ${star}
    a ${o(12, 12, 3.4)}`,
  // La lyre à quatre cordes.
  blazon_lyre: `
    - M8.5 18c-3-1.8-3.8-5.6-2.3-8.6.8-1.5 1.1-2.7.3-4.2M15.5 18c3-1.8 3.8-5.6 2.3-8.6-.8-1.5-1.1-2.7-.3-4.2
    - M6.6 8h10.8M9.8 8v9M11.9 8v9M14.1 8v9
    a M8 17.5h8c0 1.7-1.8 2.8-4 2.8s-4-1.1-4-2.8Z`,
};

/** Feuilles d'une branche de laurier, de `from` à `to` degrés, sur un cercle de rayon 21 d'une grille de 48. */
const leaves = (from: number, to: number) =>
  Array.from({ length: 7 }, (_, i) => {
    const deg = from + ((to - from) * i) / 6;
    const [x, y] = at(24, 21, deg);
    return ellipse(fixed(x), fixed(y), 3.4, 1.6, deg + (from < to ? 40 : -40));
  }).join('');
const beads = Array.from({ length: 12 }, (_, i) => {
  const [x, y] = at(24, 21.6, i * 30 + 15);
  return o(fixed(x), fixed(y), 1.3);
}).join('');

/** Cadres de profil (#753), sur une grille de 48, autour d'un blason de 72 % de leur taille. */
const FRAMES: Record<string, string> = {
  // Deux branches de laurier, nouées en bas.
  frame_laurel: `
    - M20 44.5A21 21 0 0 1 24 3M28 44.5A21 21 0 0 0 24 3
    a ${leaves(200, 340)}${leaves(160, 20)}
    a M21.5 42.5 24 45l2.5-2.5L24 40Z`,
  // Un double anneau doré, perlé.
  frame_gilded: `
    l ${o(24, 24, 22.8)}
    l ${o(24, 24, 20.4)}
    a ${beads}`,
};

export const COSMETIC_EMBLEM_IDS = Object.keys(EMBLEMS);
export const COSMETIC_FRAME_IDS = Object.keys(FRAMES);

/** Repli : un disque, pour un cosmétique que ce client ne connaît pas encore. */
const FALLBACK = `- ${o(12, 12, 6)}`;

export interface CosmeticProps extends IllustrationProps {
  cosmetic: string;
}

/** Emblème d'un blason d'apparat ; décoratif par défaut. */
export function CosmeticEmblem({ cosmetic, ...props }: CosmeticProps) {
  return (
    <Svg viewBox="0 0 24 24" width={24} height={24} strokeWidth={1.5} {...props}>
      {drawing(EMBLEMS, cosmetic, FALLBACK)}
    </Svg>
  );
}

/** Cadre de profil, à poser par-dessus le blason qu'il entoure ; décoratif par défaut. */
export function CosmeticFrame({ cosmetic, ...props }: CosmeticProps) {
  return (
    <Svg viewBox="0 0 48 48" width={48} height={48} strokeWidth={1.5} {...props}>
      {drawing(FRAMES, cosmetic, `- ${o(24, 24, 22)}`)}
    </Svg>
  );
}
