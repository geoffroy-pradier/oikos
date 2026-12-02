import { isAllowedPushEndpoint, PUSH_SETTINGS } from '@oikos/config/push';
import {
  effectivePreferences,
  NOTIFICATION_TYPES,
  NOTIFICATIONS_SET_PREFERENCES_ERROR_CODES,
  NOTIFICATIONS_SUBSCRIBE_ERROR_CODES,
  NOTIFICATIONS_UNSUBSCRIBE_ERROR_CODES,
  notificationsSetPreferencesInputSchema,
  notificationsSetPreferencesOutputSchema,
  notificationsSubscribeInputSchema,
  notificationsSubscribeOutputSchema,
  notificationsUnsubscribeInputSchema,
  notificationsUnsubscribeOutputSchema,
  type DomainEvent,
} from '@oikos/contracts';
import type { Db } from '@oikos/db';
import { sql } from 'kysely';
import { defineCommand } from '../registry';

// Notifications push (docs/specs/10-ux-ui.md, Exigences ; #758). Réglages du compte, pas du jeu : ouvertes même à un
// compte suspendu ou exclu, qui doit pouvoir couper ce qui lui arrive. Le point d'envoi et les clés, données de
// l'appareil, ne sont gardés ni dans le journal (empreinte seule), ni dans une réponse, ni dans un événement.

/** Les commandes de notifications d'un compte passent l'une après l'autre : limite d'appareils et préférences exactes. */
const lockAccount = (trx: Db, userId: string) =>
  sql`select pg_advisory_xact_lock(hashtextextended(${`notifications:${userId}`}, 0))`.execute(trx);

/** Retire un abonnement, au nom du propriétaire ; l'événement ne part que s'il existait encore. */
async function removeSubscription(
  trx: Db,
  subscriptionId: string,
  reason: 'unsubscribed' | 'replaced' | 'evicted',
  emit: (event: DomainEvent) => void,
): Promise<boolean> {
  const { rows } = await sql<{
    user_id: string | null;
  }>`select game.remove_push_subscription(${subscriptionId}) as user_id`.execute(trx);
  const userId = rows[0]?.user_id ?? null;
  if (userId) emit({ type: 'PushUnsubscribed', payload: { userId, subscriptionId, reason } });
  return userId !== null;
}

export const notificationsSubscribe = defineCommand({
  name: 'notifications.subscribe',
  input: notificationsSubscribeInputSchema,
  output: notificationsSubscribeOutputSchema,
  errors: NOTIFICATIONS_SUBSCRIBE_ERROR_CODES,
  moderation: 'exempt',
  redactInput: true,
  async handler({ trx, userId, emit }, input) {
    if (!isAllowedPushEndpoint(input.endpoint))
      return {
        ok: false,
        error: { code: 'PUSH_SERVICE_NOT_ALLOWED', message: 'Unknown push service.' },
      };
    // Le compte, puis le point d'envoi : deux comptes qui abonnent le même appareil passent l'un après l'autre, et le
    // second le reprend au premier.
    await lockAccount(trx, userId);
    await sql`select pg_advisory_xact_lock(hashtextextended(${`push_endpoint:${input.endpoint}`}, 0))`.execute(
      trx,
    );
    const held = await trx
      .selectFrom('game.push_subscriptions')
      .select(['id', 'user_id', 'p256dh', 'auth', 'device'])
      .where('endpoint', '=', input.endpoint)
      .executeTakeFirst();
    if (
      held?.user_id === userId &&
      held.p256dh === input.keys.p256dh &&
      held.auth === input.keys.auth &&
      held.device === input.device
    )
      return { ok: true, data: { subscriptionId: held.id } };
    if (held) await removeSubscription(trx, held.id, 'replaced', emit);
    const { id } = await trx
      .insertInto('game.push_subscriptions')
      .values({
        user_id: userId,
        endpoint: input.endpoint,
        p256dh: input.keys.p256dh,
        auth: input.keys.auth,
        device: input.device,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    emit({ type: 'PushSubscribed', payload: { userId, subscriptionId: id } });
    // Au-delà de la limite, les plus anciens appareils du compte sont retirés.
    const surplus = await trx
      .selectFrom('game.push_subscriptions')
      .select('id')
      .where('user_id', '=', userId)
      .where('id', '<>', id)
      .orderBy('created_at', 'desc')
      .orderBy('id', 'desc')
      .offset(PUSH_SETTINGS.maxSubscriptionsPerAccount - 1)
      .execute();
    for (const { id: old } of surplus) await removeSubscription(trx, old, 'evicted', emit);
    return { ok: true, data: { subscriptionId: id } };
  },
});

export const notificationsUnsubscribe = defineCommand({
  name: 'notifications.unsubscribe',
  input: notificationsUnsubscribeInputSchema,
  output: notificationsUnsubscribeOutputSchema,
  errors: NOTIFICATIONS_UNSUBSCRIBE_ERROR_CODES,
  moderation: 'exempt',
  redactInput: true,
  async handler({ trx, userId, emit }, input) {
    await lockAccount(trx, userId);
    const own = await trx
      .selectFrom('game.push_subscriptions')
      .select('id')
      .where('endpoint', '=', input.endpoint)
      .where('user_id', '=', userId)
      .executeTakeFirst();
    const removed = own ? await removeSubscription(trx, own.id, 'unsubscribed', emit) : false;
    return { ok: true, data: { removed } };
  },
});

export const notificationsSetPreferences = defineCommand({
  name: 'notifications.setPreferences',
  input: notificationsSetPreferencesInputSchema,
  output: notificationsSetPreferencesOutputSchema,
  errors: NOTIFICATIONS_SET_PREFERENCES_ERROR_CODES,
  moderation: 'exempt',
  async handler({ trx, userId, emit }, input) {
    await lockAccount(trx, userId);
    const current = effectivePreferences(
      await trx
        .selectFrom('game.notification_preferences')
        .select(['type', 'enabled'])
        .where('user_id', '=', userId)
        .execute(),
    );
    // Seuls les types dont l'état change sont écrits, et nommés par l'événement.
    const changes = NOTIFICATION_TYPES.flatMap((type) => {
      const enabled = input.preferences[type];
      return enabled === undefined || enabled === current[type] ? [] : [{ type, enabled }];
    });
    if (changes.length > 0) {
      await trx
        .insertInto('game.notification_preferences')
        .values(changes.map(({ type, enabled }) => ({ user_id: userId, type, enabled })))
        .onConflict((conflict) =>
          conflict
            .columns(['user_id', 'type'])
            .doUpdateSet({ enabled: (eb) => eb.ref('excluded.enabled') }),
        )
        .execute();
      const changed = Object.fromEntries(changes.map(({ type, enabled }) => [type, enabled]));
      emit({ type: 'NotificationPreferencesSet', payload: { userId, preferences: changed } });
      Object.assign(current, changed);
    }
    return { ok: true, data: { preferences: current } };
  },
});
