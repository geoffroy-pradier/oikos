import { isAllowedPushEndpoint, PUSH_SETTINGS } from '@oikos/config/push';
import {
  canonicalPushEndpoint,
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
    // Forme canonique (#1295) : deux écritures d'un même appareil (casse de l'hôte, fragment) prennent le même verrou et
    // la même ligne. Un point d'envoi qui n'en a pas n'est pas celui d'un navigateur.
    const endpoint = canonicalPushEndpoint(input.endpoint);
    if (endpoint === null || !isAllowedPushEndpoint(endpoint))
      return {
        ok: false,
        error: { code: 'PUSH_SERVICE_NOT_ALLOWED', message: 'Unknown push service.' },
      };
    // Le compte, puis le point d'envoi : deux comptes qui abonnent le même appareil passent l'un après l'autre, et le
    // second le reprend au premier.
    await lockAccount(trx, userId);
    await sql`select pg_advisory_xact_lock(hashtextextended(${`push_endpoint:${endpoint}`}, 0))`.execute(
      trx,
    );
    // La forme canonique, et la forme reçue : une ligne gardée avant #1295 sous une autre écriture est aussi reprise.
    const held = await trx
      .selectFrom('game.push_subscriptions')
      .select(['id', 'user_id', 'endpoint', 'p256dh', 'auth', 'device'])
      .where('endpoint', 'in', [input.endpoint, endpoint])
      .orderBy('id')
      .execute();
    const same = held.find(
      (row) =>
        row.endpoint === endpoint &&
        row.user_id === userId &&
        row.p256dh === input.keys.p256dh &&
        row.auth === input.keys.auth &&
        row.device === input.device,
    );
    for (const row of held)
      if (row !== same) await removeSubscription(trx, row.id, 'replaced', emit);
    if (same) return { ok: true, data: { subscriptionId: same.id } };
    const { id } = await trx
      .insertInto('game.push_subscriptions')
      .values({
        user_id: userId,
        endpoint,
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
    // La forme canonique, comme à l'abonnement (#1295), et la forme reçue : un appareil abonné avant elle se retire encore.
    const endpoints = [input.endpoint, canonicalPushEndpoint(input.endpoint) ?? input.endpoint];
    const own = await trx
      .selectFrom('game.push_subscriptions')
      .select('id')
      .where('endpoint', 'in', endpoints)
      .where('user_id', '=', userId)
      .orderBy('id')
      .execute();
    let removed = false;
    for (const { id } of own)
      removed = (await removeSubscription(trx, id, 'unsubscribed', emit)) || removed;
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
