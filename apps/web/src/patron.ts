import { z } from 'zod';
import { useRows } from './data';

const periodSchema = z.object({
  starts_at: z.iso.datetime({ offset: true }),
  ends_at: z.iso.datetime({ offset: true }).nullable(),
});

/**
 * Vrai si une période du droit Mécène (`my_entitlements`, 9, #752) court à l'instant `now` ; faux sans période en cours
 * ou si la lecture est illisible : l'écran n'offre jamais un avantage qu'il ne sait pas acquis (la base en décide).
 */
export function patronActive(rows: unknown, now: number): boolean {
  const periods = z.array(periodSchema).safeParse(rows);
  return (
    periods.success &&
    periods.data.some(
      (period) =>
        Date.parse(period.starts_at) <= now &&
        (period.ends_at === null || now < Date.parse(period.ends_at)),
    )
  );
}

/** Le compte est-il Mécène, d'après ses droits lus à l'ouverture de l'écran. */
export function usePatron(): boolean {
  const { rows } = useRows<unknown>('my_entitlements', 'starts_at, ends_at', 'starts_at', {
    entitlement: 'patron',
  });
  return rows !== null && patronActive(rows, Date.now());
}
