import { domainEventSchema, type DomainEvent } from '@oikos/contracts';
import type { Db } from '@oikos/db';
import { randomUUID } from 'node:crypto';
import {
  fakeCheckoutPage,
  fakeResultPage,
  isFakeProvider,
  pageLocale,
  type PaymentNotice,
  type PaymentProvider,
  type PaymentProviderName,
} from '@oikos/payments';
import type { Env, Hono, MiddlewareHandler } from 'hono';
import { sql } from 'kysely';
import { placeOrnament } from './city-ornaments';
import { refundOrder } from './refunds';
import type { Telemetry } from './telemetry';

/** Issue d'un avis vérifié : il a réglé sa commande, il ne change rien, ou il avait déjà été reçu. */
export type NoticeOutcome = 'applied' | 'ignored' | 'replayed';

type Order = { id: string; user_id: string; grants: string[]; duration_days: number | null };

/**
 * Accorde les droits d'une commande, une période chacun, datée et placée par la base après celle qui court. Un don
 * (#753) n'en a aucun : rien n'est écrit, quelle que soit la nature de l'avis.
 */
async function grant(trx: Db, order: Order, noticeId: string | null): Promise<DomainEvent[]> {
  if (order.grants.length === 0) return [];
  const granted = await trx
    .insertInto('game.entitlements')
    .values(
      order.grants.map((entitlement) => ({
        user_id: order.user_id,
        entitlement,
        order_id: order.id,
        notice_id: noticeId,
        // La période demandée compte à partir de maintenant ; la base la place après celle qui court (#752).
        ends_at: sql<Date | null>`now() + ${order.duration_days}::int * interval '1 day'`,
      })),
    )
    .returning(['entitlement', 'starts_at', 'ends_at'])
    .execute();
  return granted.map(({ entitlement, starts_at, ends_at }) => ({
    type: 'EntitlementGranted',
    payload: {
      userId: order.user_id,
      orderId: order.id,
      entitlement,
      startsAt: starts_at.toISOString(),
      endsAt: ends_at?.toISOString() ?? null,
    },
  }));
}

/**
 * Applique un avis vérifié du fournisseur (ADR 0015, #751, #752), dans une seule transaction, la commande verrouillée,
 * chez ce fournisseur, au montant et dans la devise de l'avis :
 * - un avis de paiement règle une commande ouverte, ou paie une commande en échec que le fournisseur encaisse ensuite ;
 *   payée, elle accorde ses droits pour la durée qu'elle a vendue ;
 * - un avis de renouvellement porte sur un abonnement payé et non résilié : réussi, il accorde une période de plus ; en
 *   échec, il n'accorde rien, et le droit finit à la fin de la période payée ;
 * - un avis de remboursement (#754) porte sur une commande payée, remboursée en entier : il retire ses droits, même
 *   ceux de ses renouvellements, vide le cosmétique choisi d'un droit retiré et retire l'ornement d'un don.
 * Les périodes d'un même droit se suivent sans se recouvrir. L'avis est gardé, une fois par identifiant : rejoué, même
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
      // Le verrou ordonne les avis d'une même commande, et sa résiliation : le second voit l'état laissé par le premier.
      const order = await trx
        .selectFrom('game.shop_orders')
        .select(['id', 'user_id', 'status', 'price_cents', 'provider', 'grants', 'duration_days'])
        .select(['cancelled_at'])
        .where('id', '=', notice.orderId)
        .forUpdate()
        .executeTakeFirst();
      const renewal = notice.kind === 'renewal.succeeded' || notice.kind === 'renewal.failed';
      const applies =
        order !== undefined &&
        order.provider === provider &&
        order.price_cents === notice.amountCents &&
        notice.currency === 'EUR' &&
        (notice.kind === 'payment.refunded'
          ? order.status === 'paid'
          : renewal
            ? order.status === 'paid' && order.duration_days !== null && order.cancelled_at === null
            : order.status === 'open' ||
              (order.status === 'failed' && notice.kind === 'payment.succeeded'));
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
      if (!applies || !order) return 'ignored';
      const events: DomainEvent[] = [];
      if (notice.kind === 'payment.refunded') events.push(...(await refundOrder(trx, order)));
      else if (notice.kind === 'renewal.succeeded')
        events.push(...(await grant(trx, order, kept.id)));
      else if (notice.kind === 'renewal.failed')
        events.push({
          type: 'SubscriptionRenewalFailed',
          payload: { orderId: order.id, userId: order.user_id },
        });
      else {
        const status = notice.kind === 'payment.succeeded' ? 'paid' : 'failed';
        await trx
          .updateTable('game.shop_orders')
          .set({ status })
          .where('id', '=', order.id)
          .execute();
        events.push({
          type: 'ShopOrderSettled',
          payload: { orderId: order.id, userId: order.user_id, status },
        });
        if (status === 'paid') {
          events.push(...(await grant(trx, order, null)));
          // Un don payé, d'ouvert ou d'en échec, pose son ornement (#753), une fois : la commande est verrouillée.
          events.push(...(await placeOrnament(trx, order.id)));
        }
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

const ORDER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const AMOUNT = /^[1-9]\d{0,5}$/;

/**
 * Page de paiement du fournisseur factice (ADR 0015), servie par l'API en local : le montant de la commande, payer ou
 * refuser. Le bouton signe un avis du montant affiché et le remet à la route d'avis, par la même application, comme le
 * ferait le fournisseur réel ; un montant changé dans l'adresse n'est donc pas accepté. Aucun argent ne circule.
 */
export function registerFakeCheckout<E extends Env>(
  app: Hono<E>,
  payments: PaymentProvider | undefined,
  limit: MiddlewareHandler,
) {
  if (!payments || !isFakeProvider(payments)) return;
  const path = '/api/payments/fake/checkout/:orderId';
  app.get(path, (c) => {
    const amount = c.req.query('amountCents') ?? '';
    if (!ORDER_ID.test(c.req.param('orderId')) || !AMOUNT.test(amount)) return c.notFound();
    return c.html(fakeCheckoutPage(pageLocale(c.req.header('accept-language')), Number(amount)));
  });
  app.post(path, limit, async (c) => {
    const orderId = c.req.param('orderId');
    const form = await c.req.parseBody();
    const [outcome, amount] = [form['outcome'], form['amountCents']];
    if (!ORDER_ID.test(orderId) || typeof amount !== 'string' || !AMOUNT.test(amount))
      return c.notFound();
    if (outcome !== 'succeeded' && outcome !== 'failed') return c.notFound();
    const notice: PaymentNotice = {
      id: `evt_${randomUUID()}`,
      kind: `payment.${outcome}`,
      orderId,
      amountCents: Number(amount),
      currency: 'EUR',
    };
    const { body, signature } = payments.signNotice(notice, new Date());
    const delivered = await app.request('/api/payments/fake/notices', {
      method: 'POST',
      headers: { 'content-type': 'application/json', [payments.signatureHeader]: signature },
      body,
    });
    const reply = (await delivered.json()) as { data?: { outcome?: NoticeOutcome } };
    const result =
      reply.data?.outcome === 'applied' ? (outcome === 'succeeded' ? 'paid' : 'failed') : 'error';
    return c.html(fakeResultPage(pageLocale(c.req.header('accept-language')), result));
  });
}
