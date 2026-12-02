import { adminShopDataSchema, type AdminShopData } from '@oikos/contracts';
import type { Db } from '@oikos/db';

/** Lignes rendues au plus par liste (limite technique). */
export const MAX_SHOP_ROWS = 200;

const iso = (date: Date | null) => date?.toISOString() ?? null;

/**
 * Module Boutique d'Olympe (15.1, #754) : les commandes les plus récentes, d'un compte ou de tous, leur demande de
 * remboursement, les périodes de droit qu'elles ont accordées, et les avis d'argent que la boutique n'a pas appliqués.
 */
export async function readShop(db: Db, userId: string | null): Promise<AdminShopData> {
  let orders = db
    .selectFrom('game.shop_orders as o')
    .leftJoin('game.shop_refunds as r', 'r.order_id', 'o.id')
    .select([
      'o.id',
      'o.user_id',
      'o.offer_id',
      'o.price_cents',
      'o.status',
      'o.duration_days',
      'o.created_at',
      'o.settled_at',
      'o.cancelled_at',
      'o.refunded_at',
      'r.requested_by',
      'r.reason',
      'r.requested_at',
    ])
    .orderBy('o.created_at', 'desc')
    .orderBy('o.id', 'desc')
    .limit(MAX_SHOP_ROWS);
  if (userId) orders = orders.where('o.user_id', '=', userId);
  const rows = await orders.execute();
  const ids = rows.map((row) => row.id);
  const entitlements =
    ids.length === 0
      ? []
      : await db
          .selectFrom('game.entitlements')
          .select(['user_id', 'entitlement', 'order_id', 'starts_at', 'ends_at', 'revoked_at'])
          .where('order_id', 'in', ids)
          .orderBy('starts_at')
          .orderBy('id')
          .execute();
  let notices = db
    .selectFrom('game.payment_notices as n')
    .leftJoin('game.shop_orders as o', 'o.id', 'n.order_id')
    .select(['n.notice_id', 'n.kind', 'n.order_id', 'n.received_at'])
    .where('n.outcome', '=', 'ignored')
    .where('n.kind', 'in', ['payment.succeeded', 'renewal.succeeded', 'payment.refunded'])
    .orderBy('n.received_at', 'desc')
    .orderBy('n.id', 'desc')
    .limit(MAX_SHOP_ROWS);
  if (userId) notices = notices.where('o.user_id', '=', userId);
  return adminShopDataSchema.parse({
    userId,
    orders: rows.map((row) => ({
      id: row.id,
      userId: row.user_id,
      offerId: row.offer_id,
      priceCents: row.price_cents,
      status: row.status,
      subscription: row.duration_days !== null,
      createdAt: row.created_at.toISOString(),
      settledAt: iso(row.settled_at),
      cancelledAt: iso(row.cancelled_at),
      refundedAt: iso(row.refunded_at),
      refund:
        row.requested_at === null
          ? null
          : {
              requestedBy: row.requested_by,
              reason: row.reason,
              requestedAt: iso(row.requested_at),
            },
    })),
    entitlements: entitlements.map((row) => ({
      userId: row.user_id,
      entitlement: row.entitlement,
      orderId: row.order_id,
      startsAt: row.starts_at.toISOString(),
      endsAt: iso(row.ends_at),
      revokedAt: iso(row.revoked_at),
    })),
    unappliedNotices: (await notices.execute()).map((row) => ({
      noticeId: row.notice_id,
      kind: row.kind,
      orderId: row.order_id,
      receivedAt: row.received_at.toISOString(),
    })),
    limit: MAX_SHOP_ROWS,
  });
}
