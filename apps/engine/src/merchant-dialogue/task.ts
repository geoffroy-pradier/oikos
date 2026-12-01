import { createGateway, type AiCallStore, type AiProvider } from '@oikos/ai';
import type { ConfigLoader } from '@oikos/config';
import type { Db } from '@oikos/db';
import { sql } from 'kysely';
import { dialogueOf, dialogueRequest, refusalBeforeCall, type Dialogue } from './translate';

export interface MerchantDialogueTaskRequest {
  now: Date;
  config: Pick<ConfigLoader, 'at'>;
  /** Fournisseur et journal de la passerelle IA (ADR 0005). */
  provider: AiProvider;
  store: AiCallStore;
}

/**
 * Réponse aux messages des joueurs aux marchands PNJ d'un monde (8.1, 8.4 ; #746), dans leur ordre d'arrivée, sous la
 * configuration en vigueur. Chaque message en attente est lu une fois par la passerelle (usage `merchant`), hors de
 * toute transaction ; la réplique et la contre-offre lue dans le texte, ou le refus motivé, s'écrivent avec la réponse
 * dans une transaction, qui efface le texte. Aucun appel quand le code peut décider seul : escale finie, bien que la
 * configuration ne connaît plus, nombres ambigus ou absents. IA coupée, plafond atteint ou panne : refus
 * `AI_UNAVAILABLE`, et le joueur garde le formulaire de contre-offre. Rien n'est conclu : le joueur envoie
 * `merchant.counterOffer`, que le moteur seul décide. Deux moteurs ne travaillent pas ensemble : verrou de session
 * essayé sans attendre ; la base n'admet qu'une réponse par message. Rend le nombre de messages répondus, et de
 * ceux qui portent une contre-offre.
 */
export async function answerMerchantDialogues(
  db: Db,
  worldId: string,
  request: MerchantDialogueTaskRequest,
) {
  const done = { answered: 0, proposed: 0 };
  const lock = sql`hashtextextended(${`merchant-dialogues:${worldId}`}, 0)`;
  return db.connection().execute(async (conn) => {
    const { rows } = await sql<{ locked: boolean }>`
      select pg_try_advisory_lock(${lock}) as locked
    `.execute(conn);
    if (rows[0]?.locked !== true) return done;
    try {
      const pending = await conn
        .selectFrom('game.merchant_dialogues as d')
        .innerJoin('game.merchant_offers as o', 'o.id', 'd.offer_id')
        .innerJoin('game.merchant_visits as v', 'v.id', 'o.visit_id')
        .select(['d.id', 'd.text', 'o.good_id', 'o.side', 'v.model'])
        .select(sql<boolean>`v.ends_at <= now()`.as('ended'))
        .where('d.world_id', '=', worldId)
        .where('d.status', '=', 'pending')
        .orderBy('d.created_at')
        .orderBy('d.id')
        .execute();
      if (pending.length === 0) return done;
      const { config } = await request.config.at(request.now);
      const gateway = createGateway({
        provider: request.provider,
        store: request.store,
        settings: () => config.ai,
      });
      for (const message of pending) {
        const known = config.goods.some((good) => good.id === message.good_id);
        const early =
          message.text === null || message.ended || !known
            ? 'AI_UNAVAILABLE'
            : refusalBeforeCall(message.text);
        let dialogue: Dialogue =
          early !== null || message.text === null
            ? { refusal: early ?? 'AI_UNAVAILABLE' }
            : dialogueOf(
                await gateway(
                  dialogueRequest(
                    message.text,
                    { goodId: message.good_id, side: message.side, merchantModel: message.model },
                    config.ai.merchantReplyMaxLength,
                  ),
                ),
              );
        const write = (answer: Dialogue) =>
          db
            .updateTable('game.merchant_dialogues')
            .set({
              status: 'answered',
              text: null,
              ...('refusal' in answer
                ? { refusal: answer.refusal }
                : {
                    reply: answer.reply,
                    price_oboles: answer.priceOboles,
                    quantity: answer.quantity,
                  }),
            })
            .where('id', '=', message.id)
            .where('status', '=', 'pending')
            .executeTakeFirst();
        let written: Awaited<ReturnType<typeof write>>;
        try {
          written = await write(dialogue);
        } catch (error) {
          // Une réponse que la base refuse ne laisse pas le message en attente, ni le modèle rappelé à chaque passage :
          // le refus `INVALID_PROPOSAL` s'écrit à sa place et efface le texte.
          console.error(`Merchant dialogue ${message.id}: answer refused by the database`, error);
          dialogue = { refusal: 'INVALID_PROPOSAL' };
          try {
            written = await write(dialogue);
          } catch (again) {
            console.error(`Merchant dialogue ${message.id}: refusal not recorded`, again);
            continue;
          }
        }
        // Déjà répondu par un autre moteur : rien n'a changé, rien n'est compté.
        if (Number(written?.numUpdatedRows ?? 0) === 0) continue;
        done.answered += 1;
        if ('reply' in dialogue) done.proposed += 1;
      }
      return done;
    } finally {
      await sql`select pg_advisory_unlock(${lock})`.execute(conn);
    }
  });
}

/** Messages de tous les mondes ; l'échec d'un monde n'arrête pas les autres et il est rapporté. */
export async function answerAllMerchantDialogues(db: Db, request: MerchantDialogueTaskRequest) {
  const worlds = await db.selectFrom('game.worlds').select('id').orderBy('id').execute();
  const results: { worldId: string; answered: number; proposed: number; error?: string }[] = [];
  for (const { id: worldId } of worlds) {
    try {
      results.push({ worldId, ...(await answerMerchantDialogues(db, worldId, request)) });
    } catch (error) {
      console.error(`World ${worldId}: merchant dialogues failed`, error);
      const message = error instanceof Error ? error.message : String(error);
      results.push({ worldId, answered: 0, proposed: 0, error: message });
    }
  }
  return results;
}
