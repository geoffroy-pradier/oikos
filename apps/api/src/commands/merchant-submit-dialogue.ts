import { dbCallStore, isCapped } from '@oikos/ai';
import {
  MERCHANT_SUBMIT_DIALOGUE_ERROR_CODES,
  merchantSubmitDialogueInputSchema,
  merchantSubmitDialogueOutputSchema,
} from '@oikos/contracts';
import { notSanctioned } from '@oikos/db';
import { accountHouseId } from '@oikos/operations';
import { aiDailyQuota, dailyCloseAt, gameDayAt } from '@oikos/sim';
import { sql } from 'kysely';
import { isPatron } from '../patron';
import { defineCommand, type CommandResult } from '../registry';

const refuse = (code: string, message: string): CommandResult<never> => ({
  ok: false,
  error: { code, message },
});
const PENDING = {
  code: 'DIALOGUE_PENDING',
  message: 'A message to this merchant is still pending.',
};

/**
 * Message à un marchand PNJ en escale (docs/specs/08-ia.md, 8.1 et 8.4 ; #746) : mis en file pour le moteur, qui le
 * fait lire par la passerelle IA et répond par la réplique du marchand avec la contre-offre qu'il y lit. L'API
 * n'appelle jamais l'IA (11) et ne conclut rien : le joueur envoie ensuite `merchant.counterOffer`, que le moteur seul
 * décide. Refusée (`AI_UNAVAILABLE`) quand l'usage `merchant` est coupé, quand son plafond du mois est atteint selon la
 * règle de la passerelle (`isCapped`), ou quand la maison a écrit tous ses messages du jour de jeu
 * (`ai.merchantDailyQuotaPerHouse`, relevé pour un compte Mécène, #752) : le formulaire de contre-offre reste la voie
 * du jeu. Un seul message en attente par maison et par offre. Le texte n'entre pas au journal des commandes (ADR 0002).
 */
export const merchantSubmitDialogue = defineCommand({
  name: 'merchant.submitDialogue',
  input: merchantSubmitDialogueInputSchema,
  output: merchantSubmitDialogueOutputSchema,
  errors: MERCHANT_SUBMIT_DIALOGUE_ERROR_CODES,
  redactInput: true,
  // La base fait foi sous concurrence : un seul message en attente par maison et par offre.
  errorByConstraint: { merchant_dialogues_one_pending_idx: PENDING },
  async handler({ trx, userId, emit, config, now }, input) {
    const house = await trx
      .selectFrom('game.houses')
      .select(['id', 'world_id', 'user_id'])
      .where('id', '=', accountHouseId(userId))
      .executeTakeFirst();
    if (!house) return refuse('HOUSE_NOT_FOUND', 'This account has no house.');
    const sanctioned = await trx
      .selectFrom('game.houses as h')
      .select('h.id')
      .where('h.id', '=', house.id)
      .where((eb) => eb.not(notSanctioned(sql.ref('h.user_id'))))
      .executeTakeFirst();
    if (sanctioned) return refuse('SUSPENDED', 'This account is suspended.');
    const offer = await trx
      .selectFrom('game.merchant_offers as o')
      .innerJoin('game.merchant_visits as v', 'v.id', 'o.visit_id')
      .select(['o.id', 'o.good_id'])
      .select(sql<boolean>`v.starts_at <= now() and now() < v.ends_at`.as('in_port'))
      .where('o.id', '=', input.offerId)
      .where('o.world_id', '=', house.world_id)
      .executeTakeFirst();
    if (!offer || !config.goods.some((good) => good.id === offer.good_id))
      return refuse('OFFER_NOT_FOUND', 'Unknown offer.');
    if (!offer.in_port) return refuse('MERCHANT_NOT_IN_PORT', 'This merchant is not in port.');
    const { ai } = config;
    const unavailable = refuse('AI_UNAVAILABLE', 'Dialogue is unavailable: use the form.');
    if (!ai.usages.merchant.enabled || ai.merchantDailyQuotaPerHouse === 0) return unavailable;
    if (isCapped(ai, 'merchant', await dbCallStore(trx).spentThisMonth('merchant', now)))
      return unavailable;
    // Les messages de la maison se suivent : chacun compte, verrou pris, ceux que les précédents ont écrits.
    await sql`select pg_advisory_xact_lock(hashtextextended(${`merchant.dialogue:${house.id}`}, 0))`.execute(
      trx,
    );
    const dayStart = dailyCloseAt(gameDayAt(now, config.clock), config.clock);
    const given = await trx
      .selectFrom('game.merchant_dialogues')
      .select((eb) => eb.fn.countAll<string>().as('count'))
      .where('house_id', '=', house.id)
      .where('created_at', '>=', dayStart)
      .executeTakeFirstOrThrow();
    // Quota relevé pour un compte Mécène (#752), sans changer le plafond mensuel de l'usage.
    const quota = aiDailyQuota(
      ai.merchantDailyQuotaPerHouse,
      await isPatron(trx, userId),
      config.shop?.patronAiQuotaBps,
    );
    if (Number(given.count) >= quota) return unavailable;
    const pending = await trx
      .selectFrom('game.merchant_dialogues')
      .select('id')
      .where('house_id', '=', house.id)
      .where('offer_id', '=', offer.id)
      .where('status', '=', 'pending')
      .executeTakeFirst();
    if (pending) return { ok: false, error: PENDING };
    const dialogue = await trx
      .insertInto('game.merchant_dialogues')
      .values({
        world_id: house.world_id,
        house_id: house.id,
        offer_id: offer.id,
        text: input.text,
      })
      .returning(['id', 'created_at'])
      .executeTakeFirstOrThrow();
    emit({
      type: 'MerchantDialogueSubmitted',
      payload: { houseId: house.id, offerId: offer.id, dialogueId: dialogue.id },
    });
    return {
      ok: true,
      data: {
        dialogueId: dialogue.id,
        offerId: offer.id,
        submittedAt: dialogue.created_at.toISOString(),
      },
    };
  },
});
