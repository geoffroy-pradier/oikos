import type { ConfigLoader } from '@oikos/config';
import {
  effectivePreferences,
  localeSchema,
  notificationTypeSchema,
  pushUnsubscribedSchema,
} from '@oikos/contracts';
import { notSanctioned, type Db } from '@oikos/db';
import { sql } from 'kysely';
import { composeGrouped, composePush } from '../push/compose';
import { PUSH_SETTINGS } from '@oikos/config/push';
import { sendPush, type PushFetch, type PushOutcome } from '../push/send';
import type { Vapid } from '../push/webpush';

export type DeliverSummary = Record<PushOutcome, number>;

interface Claimed {
  id: string;
  push_id: string;
  subscription_id: string;
  attempts: number;
}

/**
 * Envoie aux appareils les envois préparés et échus (#759), hors de toute transaction de jeu. Chaque envoi par appareil
 * est d'abord réservé (essai compté, prochain essai daté : `retrySeconds`, doublé à chaque essai) dans une transaction
 * courte qui saute ceux qu'un autre passage tient ; la requête part ensuite, puis son issue est notée. Un abonnement
 * expiré (404, 410) est retiré par `game.remove_push_subscription`, avec `PushUnsubscribed` ; un envoi à retenter
 * reste à faire jusqu'à `maxAttempts` essais. Un envoi dont le type a été coupé, ou dont le compte a été suspendu ou
 * exclu depuis la préparation, n'est pas fait (`refused`), comme un point d'envoi hors des services admis. La charge
 * est composée dans la langue du compte (français sans choix) ; rien ne la journalise.
 */
export async function deliverPushes(
  db: Db,
  options: { now: Date; config: Pick<ConfigLoader, 'at'>; vapid: Vapid; fetch?: PushFetch },
): Promise<DeliverSummary> {
  const settings = (await options.config.at(options.now)).config.notifications;
  const summary: DeliverSummary = { sent: 0, expired: 0, retry: 0, rejected: 0, refused: 0 };
  // Réservés par lots de `PUSH_SETTINGS.concurrency`, juste avant leur envoi en parallèle : un lot se termine en
  // `requestTimeoutMs` au plus, avant l'échéance de sa réservation (`retrySeconds`, 30 s au moins). Un autre moteur ne
  // reprend donc pas un envoi encore en cours.
  for (let left = settings.batchSize; left > 0;) {
    const claimed = await sql<Claimed>`
      update game.push_deliveries d
      set attempts = d.attempts + 1, updated_at = now(),
        next_attempt_at = now() + make_interval(secs => ${settings.retrySeconds}::double precision * 2 ^ d.attempts)
      where d.id in (select id from game.push_deliveries where status = 'pending' and next_attempt_at <= now()
        order by next_attempt_at, id limit ${Math.min(left, PUSH_SETTINGS.concurrency)} for update skip locked)
      returning d.id, d.push_id, d.subscription_id, d.attempts`.execute(db);
    if (claimed.rows.length === 0) break;
    left -= claimed.rows.length;
    const results = await Promise.allSettled(
      claimed.rows.map(async (delivery) => {
        // Une charge qui ne se compose pas ou dépasse la taille admise : refusée, sans arrêter le lot.
        const outcome = await deliver(db, delivery, {
          ...options,
          ttlSeconds: settings.ttlSeconds,
        }).catch((): PushOutcome => 'rejected');
        summary[outcome] += 1;
        await record(db, delivery, outcome, settings.maxAttempts);
      }),
    );
    const failed = results.find((result) => result.status === 'rejected');
    if (failed) throw failed.reason;
  }
  return summary;
}

/** Note l'issue d'un envoi : retire un abonnement expiré, ou fixe l'état de l'envoi (à retenter : il reste à faire). */
async function record(db: Db, delivery: Claimed, outcome: PushOutcome, maxAttempts: number) {
  await db.transaction().execute(async (trx) => {
    if (outcome === 'expired') {
      const { rows } = await sql<{ user_id: string | null }>`
        select game.remove_push_subscription(${delivery.subscription_id}) as user_id`.execute(trx);
      const userId = rows[0]?.user_id;
      if (userId) {
        const event = pushUnsubscribedSchema.parse({
          type: 'PushUnsubscribed',
          payload: { userId, subscriptionId: delivery.subscription_id, reason: 'expired' },
        });
        await trx
          .insertInto('game.domain_events')
          .values({ command_id: null, type: event.type, payload: JSON.stringify(event.payload) })
          .execute();
      }
      return;
    }
    const status =
      outcome === 'sent' || outcome === 'refused'
        ? outcome
        : outcome === 'retry' && delivery.attempts < maxAttempts
          ? null
          : 'failed';
    if (status)
      await trx
        .updateTable('game.push_deliveries')
        .set({ status, updated_at: sql<Date>`now()` })
        .where('id', '=', delivery.id)
        .execute();
  });
}

/** Compose et envoie un envoi réservé, s'il est encore permis. */
async function deliver(
  db: Db,
  delivery: Claimed,
  options: { now: Date; vapid: Vapid; fetch?: PushFetch; ttlSeconds: number },
): Promise<PushOutcome> {
  const target = await db
    .selectFrom('game.push_subscriptions as s')
    .leftJoin('game.account_locales as l', 'l.user_id', 's.user_id')
    .select(['s.user_id', 's.endpoint', 's.p256dh', 's.auth', 'l.locale'])
    .where('s.id', '=', delivery.subscription_id)
    .executeTakeFirst();
  // Retiré entre la réservation et l'envoi : plus rien à faire.
  if (!target) return 'refused';
  const notifications = await db
    .selectFrom('game.notifications')
    .select(['type', 'params'])
    .where('push_id', '=', delivery.push_id)
    .orderBy('created_at')
    .execute();
  const preferences = effectivePreferences(
    await db
      .selectFrom('game.notification_preferences')
      .select(['type', 'enabled'])
      .where('user_id', '=', target.user_id)
      .execute(),
  );
  const { rows } = await sql<{
    free: boolean;
  }>`select ${notSanctioned(target.user_id)} as free`.execute(db);
  const single = notifications.length === 1 ? notifications[0] : undefined;
  const type = single ? notificationTypeSchema.parse(single.type) : null;
  if (rows[0]?.free !== true || (type && !preferences[type])) return 'refused';
  const locale = localeSchema.catch('fr').parse(target.locale);
  const text =
    single && type
      ? composePush(locale, type, single.params)
      : composeGrouped(locale, notifications.length);
  return sendPush(target, { type: type ?? 'grouped', ...text }, options);
}
