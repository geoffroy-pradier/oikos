import type { ConfigLoader } from '@oikos/config';
import { effectivePreferences } from '@oikos/contracts';
import { notSanctioned, type Db } from '@oikos/db';
import { sql } from 'kysely';

export interface PlanSummary {
  /** Envois posés, dont regroupés. */
  pushes: number;
  grouped: number;
  /** Notifications écartées : type coupé, aucun appareil, compte suspendu ou exclu, ou trop ancienne. */
  skipped: number;
}

/**
 * Prépare les envois des notifications à pousser (#759), dans une transaction, sous un verrou propre à la tâche : deux
 * passages concurrents se suivent. Pour chaque compte, une notification est écartée, sans envoi et pour toujours, si
 * son type est coupé, si le compte n'a aucun appareil abonné, ou s'il est suspendu ou exclu (décision de #759 : il garde
 * sa liste, mais rien n'arrive sur ses appareils), ou si elle attend depuis plus de `notifications.ttlSeconds`, la durée
 * où un service push garde un envoi : elle ne dirait plus rien d'actuel. Les autres partent, les plus anciennes d'abord, une par envoi, au
 * plus `notifications.maxPerHour` envois par compte sur l'heure glissante ; au-delà, le dernier envoi permis les
 * regroupe toutes, et sans envoi permis elles attendent. Chaque envoi part vers chaque appareil du compte.
 */
export async function planPushes(
  db: Db,
  { now, config }: { now: Date; config: Pick<ConfigLoader, 'at'> },
): Promise<PlanSummary> {
  const { maxPerHour, ttlSeconds } = (await config.at(now)).config.notifications;
  return db.transaction().execute(async (trx) => {
    await sql`select pg_advisory_xact_lock(hashtextextended('notifications:plan', 0))`.execute(trx);
    const summary: PlanSummary = { pushes: 0, grouped: 0, skipped: 0 };
    const accounts = await trx
      .selectFrom('game.notifications')
      .select('user_id')
      .distinct()
      .where('push_status', '=', 'pending')
      .orderBy('user_id')
      .execute();
    for (const { user_id: userId } of accounts) {
      const pending = await trx
        .selectFrom('game.notifications')
        .select(['id', 'type'])
        .select(sql<boolean>`created_at < now() - make_interval(secs => ${ttlSeconds})`.as('stale'))
        .where('user_id', '=', userId)
        .where('push_status', '=', 'pending')
        .orderBy('created_at')
        .orderBy('id')
        .execute();
      const devices = await trx
        .selectFrom('game.push_subscriptions')
        .select('id')
        .where('user_id', '=', userId)
        .execute();
      const { rows } = await sql<{
        free: boolean;
      }>`select ${notSanctioned(userId)} as free`.execute(trx);
      const preferences = effectivePreferences(
        await trx
          .selectFrom('game.notification_preferences')
          .select(['type', 'enabled'])
          .where('user_id', '=', userId)
          .execute(),
      );
      const reachable = devices.length > 0 && rows[0]?.free === true;
      const [kept, skipped] = [
        pending.filter(
          (row) => reachable && !row.stale && preferences[row.type as keyof typeof preferences],
        ),
        pending.filter(
          (row) => !reachable || row.stale || !preferences[row.type as keyof typeof preferences],
        ),
      ];
      if (skipped.length > 0) {
        await trx
          .updateTable('game.notifications')
          .set({ push_status: 'skipped' })
          .where(
            'id',
            'in',
            skipped.map((row) => row.id),
          )
          .execute();
        summary.skipped += skipped.length;
      }
      const recent = await trx
        .selectFrom('game.notification_pushes')
        .select((eb) => eb.fn.countAll<string>().as('count'))
        .where('user_id', '=', userId)
        .where('created_at', '>', sql<Date>`now() - interval '1 hour'`)
        .executeTakeFirstOrThrow();
      const budget = maxPerHour - Number(recent.count);
      if (kept.length === 0 || budget <= 0) continue;
      // Une par envoi tant que le budget suffit ; sinon le dernier envoi permis regroupe le reste.
      const singles = kept.length <= budget ? kept : kept.slice(0, budget - 1);
      const groups = [
        ...singles.map((row) => [row.id]),
        ...(kept.length > singles.length ? [kept.slice(singles.length).map((row) => row.id)] : []),
      ];
      for (const ids of groups) {
        const push = await trx
          .insertInto('game.notification_pushes')
          .values({ user_id: userId, notifications: ids.length })
          .returning('id')
          .executeTakeFirstOrThrow();
        await trx
          .updateTable('game.notifications')
          .set({ push_status: 'pushed', push_id: push.id })
          .where('id', 'in', ids)
          .execute();
        await trx
          .insertInto('game.push_deliveries')
          .values(devices.map((device) => ({ push_id: push.id, subscription_id: device.id })))
          .execute();
        summary.pushes += 1;
        if (ids.length > 1) summary.grouped += 1;
      }
    }
    return summary;
  });
}
