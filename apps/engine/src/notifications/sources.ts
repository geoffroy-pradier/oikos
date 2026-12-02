import {
  liturgyAssignedSchema,
  loanDueSoonSchema,
  omenReceivedSchema,
  tradeExecutedSchema,
  voyageArrivedSchema,
  type NotificationType,
} from '@oikos/contracts';
import type { Db } from '@oikos/db';
import type { z } from 'zod';

/**
 * Un compte à notifier et les variables des textes de sa notification : des identifiants du jeu (cité, bien) et des
 * nombres, jamais un nom de joueur ni une donnée du compte.
 */
export interface Recipient {
  userId: string;
  params: Record<string, string | number>;
  /**
   * Ordre de joueur dont l'événement est une exécution (#1325) : les exécutions d'un même ordre dans une même
   * transaction n'y font qu'une notification (`groupExecutions`), dont `quantity` est la somme et `price` la moyenne.
   */
  order?: string;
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

/** Événements de domaine qui font naître une notification pour la seule maison qu'ils nomment (#759). */
export const HOUSE_SOURCES: Record<string, Source> = {
  VoyageArrived: source('ship_arrived', voyageArrivedSchema, (trx, payload) =>
    toOwner(trx, payload.houseId, (city) => ({ city }), payload.toCityId),
  ),
  LiturgyAssigned: source('liturgy_assigned', liturgyAssignedSchema, (trx, payload) =>
    toOwner(
      trx,
      payload.houseId,
      (city) => ({ city, genre: payload.genre, due: payload.due }),
      payload.cityId,
    ),
  ),
  LoanDueSoon: source('loan_due', loanDueSoonSchema, (trx, payload) =>
    toOwner(trx, payload.houseId, () => ({
      outstanding: payload.outstanding,
      days: payload.dueDay - payload.gameDay,
    })),
  ),
  OmenReceived: source('omen', omenReceivedSchema, (trx, payload) =>
    toOwner(trx, payload.houseId, () => ({ days: payload.dueDay - payload.omenDay })),
  ),
};

/**
 * Un échange de l'agora notifie le compte de chaque ordre de joueur qu'il exécute, en tout ou en partie, posé par lui
 * ou par son intendant : vendeur et acheteur ; un ordre de maison PNJ, ou la demande finale des PNJ, personne.
 */
export const TRADE_SOURCE = source('order_executed', tradeExecutedSchema, async (trx, payload) => {
  const orders = [payload.sellOrderId, ...(payload.buyOrderId ? [payload.buyOrderId] : [])];
  const rows = await trx
    .selectFrom('game.orders as o')
    .innerJoin('game.houses as h', 'h.id', 'o.house_id')
    .innerJoin('game.cities as c', 'c.id', 'o.city_id')
    .select(['h.user_id', 'o.id as orderId', 'o.side', 'c.slug'])
    .where('o.id', 'in', orders)
    .orderBy('o.side', 'desc')
    .execute();
  return rows.flatMap(({ user_id: userId, orderId, side, slug }) =>
    userId
      ? [
          {
            userId,
            order: orderId,
            params: {
              city: slug,
              good: payload.goodId,
              side,
              quantity: payload.quantity,
              price: payload.price,
            },
          },
        ]
      : [],
  );
});
