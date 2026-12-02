import type { ConfigLoader } from '@oikos/config';
import type { Db } from '@oikos/db';
import { sql } from 'kysely';
import type { PushFetch } from '../push/send';
import type { Vapid } from '../push/webpush';
import { deliverPushes, type DeliverSummary } from './deliver';
import { fillNotifications, type FillSummary } from './fill';
import { planPushes, type PlanSummary } from './plan';

const DAY_MS = 86_400_000;

export interface NotificationRun {
  filled: FillSummary;
  /** Nuls sans clé VAPID : les notifications sont listées, rien n'est poussé. */
  planned: PlanSummary | null;
  delivered: DeliverSummary | null;
  purged: number;
}

/**
 * Passage de la tâche des notifications (#759), hors de toute transaction de jeu : la file se remplit des événements
 * de domaine, les envois se préparent puis partent, et les notifications plus anciennes que `notifications.retentionDays`
 * sont purgées. Sans clé VAPID (`VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`), la liste se remplit, mais rien n'est préparé ni
 * envoyé.
 */
export async function runNotifications(
  db: Db,
  options: { now: Date; config: Pick<ConfigLoader, 'at'>; vapid: Vapid | null; fetch?: PushFetch },
): Promise<NotificationRun> {
  const filled = await fillNotifications(db, options);
  const { vapid } = options;
  const planned = vapid ? await planPushes(db, options) : null;
  const delivered = vapid ? await deliverPushes(db, { ...options, vapid }) : null;
  const { retentionDays } = (await options.config.at(options.now)).config.notifications;
  const before = new Date(options.now.getTime() - retentionDays * DAY_MS);
  const { rows } = await sql<{ purged: string }>`
    select game.purge_notifications(${before}) as purged`.execute(db);
  return { filled, planned, delivered, purged: Number(rows[0]?.purged ?? 0) };
}
