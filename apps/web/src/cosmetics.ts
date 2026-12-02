import { isCosmetic, type Cosmetic } from '@oikos/config/cosmetics';
import { useEffect } from 'react';
import { z } from 'zod';
import { COMMAND_SUCCEEDED_EVENT } from './api';
import { useRows } from './data';

/** Cosmétiques portés par une maison (#753) ; `null` : le dessin de la fondation. */
export interface HouseCosmetics {
  blazon: Cosmetic | null;
  frame: Cosmetic | null;
}
export const NO_COSMETICS: HouseCosmetics = { blazon: null, frame: null };

const name = z.string().nullable().default(null);
const row = z.object({ blazon: name, frame: name });
/** Un cosmétique que ce client ne connaît pas encore ne se dessine pas. */
const known = (value: string | null) => (value !== null && isCosmetic(value) ? value : null);

/**
 * Choix lu par `public.house_cosmetics` (une ligne au plus) ; sans ligne, ou illisible, le dessin de la fondation :
 * un cosmétique n'est qu'un ornement, son absence n'empêche rien.
 */
export function parseCosmetics(rows: unknown): HouseCosmetics {
  const parsed = z.array(row).safeParse(rows);
  const first = parsed.success ? parsed.data[0] : undefined;
  return first ? { blazon: known(first.blazon), frame: known(first.frame) } : NO_COSMETICS;
}

/** Cosmétiques d'une maison, relus après une commande réussie (un choix vient de changer) ; rien lu sans maison. */
export function useHouseCosmetics(houseId: string | null): HouseCosmetics {
  const read = useRows<unknown>(
    'house_cosmetics',
    'blazon, frame',
    'house_id',
    houseId ? { house_id: houseId } : null,
  );
  const { reload } = read;
  useEffect(() => {
    const refresh = () => void reload();
    window.addEventListener(COMMAND_SUCCEEDED_EVENT, refresh);
    return () => window.removeEventListener(COMMAND_SUCCEEDED_EVENT, refresh);
  }, [reload]);
  return read.rows === null ? NO_COSMETICS : parseCosmetics(read.rows);
}
