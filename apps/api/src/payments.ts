import { domainEventSchema, type DomainEvent } from '@oikos/contracts';
import type { Db } from '@oikos/db';
import type { PaymentNotice, PaymentProvider, PaymentProviderName } from '@oikos/payments';
import type { Env, Hono, MiddlewareHandler } from 'hono';
import { sql } from 'kysely';
import type { Telemetry } from './telemetry';

/** Issue d'un avis vérifié : il a réglé sa commande, il ne change rien, ou il avait déjà été reçu. */
export type NoticeOutcome = 'applied' | 'ignored' | 'replayed';

/**
 * Applique un avis vérifié du fournisseur (ADR 0015, #751), dans une seule transaction : la commande, verrouillée,
 * se règle si elle est ouverte, chez ce fournisseur, au montant et dans la devise de l'avis ; payée, elle accorde ses
 * droits, datés par la base, pour la durée qu'elle a vendue. L'avis est gardé, une fois par identifiant : rejoué, même
 * en même temps, il ne change rien. Aucune écriture au grand livre ni au journal des stocks.
 */
export async function applyPaymentNotice(
  db: Db,
  provider: PaymentProviderName,
  notice: PaymentNotice,
): Promise<NoticeOutcome> {
  return db
    .transaction()
    .setIsolationLevel('read committed')
    .execute(async (trx) => {
      // Le verrou ordonne deux avis de la même commande : le second la voit réglée.
      const order = await trx
        .selectFrom('game.shop_orders')
        .select(['id', 'user_id', 'status', 'price_cents', 'provider', 'grants', 'duration_days'])
        .where('id', '=', notice.orderId)
        .forUpdate()
        .executeTakeFirst();
      const applies =
        order?.status === 'open' &&
        order.provider === provider &&
        order.price_cents === notice.amountCents &&
        notice.currency === 'EUR';
      const kept = await trx
        .insertInto('game.payment_notices')
        .values({
          provider,
          notice_id: notice.id,
          order_id: order?.id ?? null,
          kind: notice.kind,
          outcome: applies ? 'applied' : 'ignored',
        })
        .onConflict((conflict) => conflict.columns(['provider', 'notice_id']).doNothing())
        .returning('id')
        .executeTakeFirst();
      if (!kept) return 'replayed';
      if (!applies) return 'ignored';
      const status = notice.kind === 'payment.succeeded' ? 'paid' : 'failed';
      await trx
        .updateTable('game.shop_orders')
        .set({ status })
        .where('id', '=', order.id)
        .execute();
      const events: DomainEvent[] = [
        { type: 'ShopOrderSettled', payload: { orderId: order.id, userId: order.user_id, status } },
      ];
      if (status === 'paid') {
        const granted = await trx
          .insertInto('game.entitlements')
          .values(
            order.grants.map((entitlement) => ({
              user_id: order.user_id,
              entitlement,
              order_id: order.id,
              ends_at: sql<Date | null>`now() + ${order.duration_days}::int * interval '1 day'`,
            })),
          )
          .returning(['entitlement', 'starts_at', 'ends_at'])
          .execute();
        for (const { entitlement, starts_at, ends_at } of granted)
          events.push({
            type: 'EntitlementGranted',
            payload: {
              userId: order.user_id,
              orderId: order.id,
              entitlement,
              startsAt: starts_at.toISOString(),
              endsAt: ends_at?.toISOString() ?? null,
            },
          });
      }
      // Événements sans commande de joueur, comme ceux d'un tick.
      await trx
        .insertInto('game.domain_events')
        .values(
          events.map((event) => ({
            command_id: null,
            type: event.type,
            payload: JSON.stringify(domainEventSchema.parse(event).payload),
          })),
        )
        .execute();
      return 'applied';
    });
}

/**
 * Route des avis du fournisseur (`POST /api/payments/:provider/notices`), sans jeton de joueur : la signature fait foi.
 * Un avis mal signé est refusé (400) et compté pour la Vigie, sans contenu ; un avis signé mais illisible est refusé
 * aussi. Tout avis vérifié reçoit 200, appliqué, ignoré ou rejoué, pour que le fournisseur cesse de l'envoyer.
 * Sans fournisseur, ou pour un autre fournisseur, la route n'existe pas (404).
 */
export function registerPaymentNotices<E extends Env>(
  app: Hono<E>,
  deps: { db: Db; payments: PaymentProvider | undefined; telemetry: Telemetry },
  limit: MiddlewareHandler,
) {
  app.post('/api/payments/:provider/notices', limit, async (c) => {
    const { payments } = deps;
    if (!payments || c.req.param('provider') !== payments.name)
      return c.json({ ok: false, error: { code: 'NOT_FOUND', message: 'No such provider.' } }, 404);
    const [body, signature] = [await c.req.text(), c.req.header(payments.signatureHeader)];
    const verified = payments.verifyNotice(body, signature, new Date());
    if (!verified.ok) {
      if (verified.reason === 'bad_signature')
        deps.telemetry.refusal('payment_notice', 'bad_signature');
      else console.error(`Payment notice from ${payments.name}: signed but malformed`);
      const code = verified.reason === 'bad_signature' ? 'BAD_SIGNATURE' : 'MALFORMED_NOTICE';
      return c.json({ ok: false, error: { code, message: 'Notice refused.' } }, 400);
    }
    const outcome = await applyPaymentNotice(deps.db, payments.name, verified.notice);
    return c.json({ ok: true, data: { outcome } });
  });
}
