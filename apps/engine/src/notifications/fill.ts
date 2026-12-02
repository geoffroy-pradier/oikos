import type { ConfigLoader } from '@oikos/config';
import type { NotificationType } from '@oikos/contracts';
import type { Db } from '@oikos/db';
import { sql } from 'kysely';
import { HOUSE_SOURCES, TRADE_SOURCE, type Recipient, type Source } from './sources';
import { VOTE_SOURCES } from './votes';

/** Curseur de la tâche dans `game.event_cursors`, posé par la migration 20261201002700. */
const CONSUMER = 'notifications';
/** Événements de domaine qui font naître une notification (#759), par type d'événement. */
export const SOURCES: Readonly<Record<string, Source>> = {
  ...HOUSE_SOURCES,
  ...VOTE_SOURCES,
  TradeExecuted: TRADE_SOURCE,
};

export interface CursorState {
  seq: bigint;
  /**
   * Attente du rang manquant qui suit le curseur : depuis quand, et le plus haut rang lu à son début ; nulle s'il n'en
   * attend aucun.
   */
  stuck: { since: Date; seq: bigint } | null;
}

/**
 * Avance le curseur sur les rangs lus après lui, triés : jusqu'au dernier rang suivi sans trou. Un rang manquant est
 * celui d'une transaction encore ouverte, qui peut le valider plus tard, ou annulée : le curseur l'attend `gapMs`
 * millisecondes depuis qu'il y a buté, puis passe d'un coup tous les rangs qui manquaient déjà au début de l'attente
 * (sous le plus haut rang lu alors) ; un trou plus loin est attendu à son tour, depuis maintenant. Les rangs lus
 * au-delà d'un trou sont traités sans attendre : seul le curseur s'arrête. Rend aussi le nombre de rangs passés.
 */
export function advanceCursor(
  state: CursorState,
  seqs: readonly bigint[],
  now: Date,
  gapMs: number,
): { cursor: CursorState; passed: bigint } {
  const waited = state.stuck !== null && now.getTime() - state.stuck.since.getTime() >= gapMs;
  let seq = state.seq;
  let passed = 0n;
  for (const next of seqs) {
    if (next <= seq) continue;
    if (next === seq + 1n) {
      seq = next;
      continue;
    }
    if (waited && state.stuck !== null && next <= state.stuck.seq) {
      passed += next - seq - 1n;
      seq = next;
      continue;
    }
    // Le même trou qu'au passage précédent garde son attente ; un trou nouveau l'ouvre maintenant.
    const same = seq === state.seq && state.stuck !== null;
    const last = seqs.at(-1) ?? next;
    return { cursor: { seq, stuck: same ? state.stuck : { since: now, seq: last } }, passed };
  }
  return { cursor: { seq, stuck: null }, passed };
}

/**
 * Un passage : événements lus, notifications nouvelles, événements sources écartés parce que leur charge ne suit pas
 * son schéma, rang du curseur après le passage, s'il attend un rang manquant, et rangs manquants passés.
 */
export interface FillSummary {
  read: number;
  created: number;
  invalid: number;
  cursor: string;
  stuck: boolean;
  passed: number;
}

/** Pose les notifications d'un événement, une par compte, sans doublon même rejoué (`notifications_once`). */
async function insertNotifications(
  trx: Db,
  eventId: string,
  type: NotificationType,
  recipients: Recipient[],
): Promise<number> {
  const unique = [...new Map(recipients.map((one) => [one.userId, one])).values()];
  if (unique.length === 0) return 0;
  const rows = await trx
    .insertInto('game.notifications')
    .values(
      unique.map(({ userId, params }) => ({
        user_id: userId,
        type,
        event_id: eventId,
        params: JSON.stringify(params),
      })),
    )
    .onConflict((conflict) => conflict.columns(['event_id', 'user_id']).doNothing())
    .returning('id')
    .execute();
  return rows.length;
}

/** Une notification d'ordre en cours de regroupement : l'événement qui la porte (le premier), le total et les prix. */
interface Execution {
  eventId: string;
  recipient: Recipient;
  quantity: number;
  /** Somme des quantités par leur prix, pour le prix moyen à l'unité. */
  value: number;
}

/**
 * Regroupe les exécutions d'un même ordre posées par une même transaction (#1325), donc un même tick ou une même
 * commande, en une notification par compte et par ordre : la quantité totale, le prix moyen à l'unité arrondi, et pour
 * identifiant d'événement le premier du groupe, qui garde `notifications_once` : un passage rejoué sur les mêmes
 * événements retombe sur la même clé.
 */
export function groupExecutions(
  executions: readonly { eventId: string; at: string; recipient: Recipient }[],
): { eventId: string; recipient: Recipient }[] {
  const groups = new Map<string, Execution>();
  for (const { eventId, at, recipient } of executions) {
    const key = `${recipient.userId}|${recipient.order}|${at}`;
    const quantity = Number(recipient.params['quantity']);
    const value = quantity * Number(recipient.params['price']);
    const group = groups.get(key);
    if (group) {
      group.quantity += quantity;
      group.value += value;
    } else {
      groups.set(key, { eventId, recipient, quantity, value });
    }
  }
  return [...groups.values()].map(({ eventId, recipient, quantity, value }) => ({
    eventId,
    recipient: {
      ...recipient,
      params: { ...recipient.params, quantity, price: Math.round(value / quantity) },
    },
  }));
}

/**
 * File des notifications (#759) : lit au plus `notifications.batchSize` événements de domaine après le curseur, pose
 * les notifications de ceux qui en font naître, puis avance le curseur, dans une seule transaction. Le curseur est
 * verrouillé : deux passages concurrents se suivent. Les destinataires sont lus au moment du passage (citoyens,
 * archontes en charge). Rejoué, un événement ne donne pas une seconde notification au même compte.
 */
export async function fillNotifications(
  db: Db,
  { now, config }: { now: Date; config: Pick<ConfigLoader, 'at'> },
): Promise<FillSummary> {
  const { batchSize, gapSeconds } = (await config.at(now)).config.notifications;
  return db.transaction().execute(async (trx) => {
    const cursor = await trx
      .selectFrom('game.event_cursors')
      .select(['seq', 'stuck_since', 'stuck_seq'])
      .where('consumer', '=', CONSUMER)
      .forUpdate()
      .executeTakeFirstOrThrow(() => new Error(`No event cursor ${CONSUMER}`));
    const events = await trx
      .selectFrom('game.domain_events')
      // L'instant de la transaction, en texte à la microseconde : un `Date` le tronquerait à la milliseconde, et deux
      // transactions de la même milliseconde se confondraient.
      .select(['id', 'seq', 'type', 'payload', sql<string>`created_at::text`.as('at')])
      .where('seq', '>', cursor.seq)
      .orderBy('seq')
      .limit(batchSize)
      .execute();
    const summary = { read: events.length, created: 0, invalid: 0 };
    const executions: { eventId: string; at: string; recipient: Recipient }[] = [];
    for (const event of events) {
      const source = SOURCES[event.type];
      if (!source) continue;
      const recipients = await source.recipients(trx, {
        type: event.type,
        payload: event.payload,
      });
      if (recipients === null) summary.invalid += 1;
      else {
        for (const recipient of recipients.filter((one) => one.order !== undefined)) {
          executions.push({ eventId: event.id, at: event.at, recipient });
        }
        summary.created += await insertNotifications(
          trx,
          event.id,
          source.type,
          recipients.filter((one) => one.order === undefined),
        );
      }
    }
    for (const { eventId, recipient } of groupExecutions(executions)) {
      summary.created += await insertNotifications(trx, eventId, 'order_executed', [recipient]);
    }
    const stuck =
      cursor.stuck_since && cursor.stuck_seq
        ? { since: cursor.stuck_since, seq: BigInt(cursor.stuck_seq) }
        : null;
    const { cursor: next, passed } = advanceCursor(
      { seq: BigInt(cursor.seq), stuck },
      events.map((event) => BigInt(event.seq)),
      now,
      gapSeconds * 1000,
    );
    await trx
      .updateTable('game.event_cursors')
      .set({
        seq: next.seq.toString(),
        stuck_since: next.stuck?.since ?? null,
        stuck_seq: next.stuck?.seq.toString() ?? null,
      })
      .where('consumer', '=', CONSUMER)
      .execute();
    return {
      ...summary,
      cursor: next.seq.toString(),
      stuck: next.stuck !== null,
      passed: Number(passed),
    };
  });
}
