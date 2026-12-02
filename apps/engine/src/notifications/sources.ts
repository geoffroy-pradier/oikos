import { voyageArrivedSchema, type NotificationType } from '@oikos/contracts';
import type { Db } from '@oikos/db';
import type { z } from 'zod';

/**
 * Un compte à notifier et les variables des textes de sa notification : des identifiants du jeu (cité, bien) et des
 * nombres, jamais un nom de joueur ni une donnée du compte.
 */
export interface Recipient {
  userId: string;
  params: Record<string, string | number>;
}

/** Ce qu'un événement de domaine fait naître : le type de notification et ses destinataires. */
export interface Source {
  type: NotificationType;
  /** Destinataires de l'événement, lus dans la base au moment du traitement ; `null` pour une charge illisible. */
  recipients(trx: Db, event: { type: string; payload: unknown }): Promise<Recipient[] | null>;
}

type EventSchema = z.ZodType<{ type: string; payload: object }>;

/** Une source dont la charge est vérifiée par le schéma de son événement avant d'en lire les destinataires. */
export function source<S extends EventSchema>(
  type: NotificationType,
  schema: S,
  recipients: (trx: Db, payload: z.infer<S>['payload']) => Promise<Recipient[]>,
): Source {
  return {
    type,
    async recipients(trx, event) {
      const parsed = schema.safeParse(event);
      return parsed.success ? recipients(trx, parsed.data.payload) : null;
    },
  };
}

/**
 * Le compte de la seule maison de l'événement, avec l'identifiant (`slug`) de la cité donnée s'il en est une ; personne
 * pour une maison PNJ, sans compte.
 */
export async function toOwner(
  trx: Db,
  houseId: string,
  params: (city: string) => Recipient['params'],
  cityId?: string,
): Promise<Recipient[]> {
  const house = await trx
    .selectFrom('game.houses')
    .select('user_id')
    .where('id', '=', houseId)
    .executeTakeFirst();
  if (!house?.user_id) return [];
  const city = cityId
    ? await trx.selectFrom('game.cities').select('slug').where('id', '=', cityId).executeTakeFirst()
    : undefined;
  return [{ userId: house.user_id, params: params(city?.slug ?? '') }];
}

/**
 * Événements de domaine qui font naître une notification pour la seule maison qu'ils nomment (#759). Les autres
 * sources (ordres exécutés, votes ouverts) sont dans `SOURCES`.
 */
export const HOUSE_SOURCES: Record<string, Source> = {
  VoyageArrived: source('ship_arrived', voyageArrivedSchema, (trx, payload) =>
    toOwner(trx, payload.houseId, (city) => ({ city }), payload.toCityId),
  ),
};
