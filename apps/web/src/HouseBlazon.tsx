import type { Blazon as BlazonValue } from '@oikos/contracts';
import { CosmeticEmblem, CosmeticFrame } from '@oikos/ui';
import { Blazon } from './Blazon';
import type { HouseCosmetics } from './cosmetics';

/**
 * Blason d'une maison et ses cosmétiques (#753) : l'emblème d'apparat à la place de celui de la fondation, sur son
 * bouclier et sa couleur, et le cadre de profil autour. Décoratif, comme le blason : le nom de la maison l'accompagne.
 */
export function HouseBlazon({
  blazon,
  cosmetics,
  className = 'size-10',
  animated = false,
}: {
  blazon: BlazonValue;
  cosmetics: HouseCosmetics;
  className?: string;
  /** Blason animé du Mécène (#752), transmis au blason, emblème d'apparat compris. */
  animated?: boolean;
}) {
  const chosen = cosmetics.blazon;
  const emblem = chosen
    ? ({ className: tone }: { className: string }) => (
        <CosmeticEmblem cosmetic={chosen} className={tone} />
      )
    : undefined;
  if (!cosmetics.frame)
    return (
      <Blazon
        blazon={blazon}
        className={className}
        animated={animated}
        {...(emblem && { emblem })}
      />
    );
  return (
    <span
      aria-hidden="true"
      data-frame={cosmetics.frame}
      className={`relative inline-grid shrink-0 place-items-center ${className}`}
    >
      <CosmeticFrame cosmetic={cosmetics.frame} className="absolute inset-0 size-full" />
      <Blazon
        blazon={blazon}
        className="size-[72%]"
        animated={animated}
        {...(emblem && { emblem })}
      />
    </span>
  );
}
