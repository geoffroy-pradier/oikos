import { AGE_RULES } from '@oikos/config';
import {
  SHOP_CHECKOUT_ERROR_CODES,
  shopCheckoutInputSchema,
  shopCheckoutOutputSchema,
} from '@oikos/contracts';
import { isAdult, localTime } from '@oikos/sim';
import { sql } from 'kysely';
import { defineCommand, type CommandResult } from '../registry';

const refuse = (code: (typeof SHOP_CHECKOUT_ERROR_CODES)[number], message: string) =>
  ({ ok: false, error: { code, message } }) satisfies CommandResult<never>;

/**
 * Le compte ouvre une commande d'une offre de la boutique (docs/specs/09-monetisation.md ; ADR 0015 ; #751), au prix qu'il
 * a vu, et reçoit l'adresse de la page de paiement du fournisseur. Achats réservés aux comptes majeurs au jour de la
 * commande, dans le fuseau du jeu ; un compte sans déclaration de naissance ne l'est pas (`ADULTS_ONLY`). La commande
 * fige le prix, les droits et la durée de l'offre : l'avis du fournisseur accordera ce qu'elle a vendu. Rien n'est écrit
 * au grand livre ni au journal des stocks : on paie en euros, hors du jeu.
 *
 * Sous le verrou du compte (#1317) : une offre sans fin dont chaque droit court déjà est refusée (`ALREADY_OWNED`), une
 * souscription l'est tant qu'un abonnement payé et non résilié du même droit court (`ALREADY_SUBSCRIBED`), et une
 * commande encore ouverte de la même offre, aux mêmes conditions, est rendue au lieu d'en ouvrir une seconde : deux
 * onglets, ou une page de paiement abandonnée puis reprise, ne font payer qu'une fois.
 */
export const shopCheckout = defineCommand({
  name: 'shop.checkout',
  input: shopCheckoutInputSchema,
  output: shopCheckoutOutputSchema,
  errors: SHOP_CHECKOUT_ERROR_CODES,
  async handler({ trx, userId, emit, config, now, settings }, input) {
    const provider = settings.payments;
    if (!provider) return refuse('SHOP_CLOSED', 'No payment provider is configured.');
    // Âge relu à chaque achat, quelle que soit l'offre : la déclaration a pu être corrigée depuis le dernier.
    const birth = await trx
      .selectFrom('game.birth_declarations')
      .select(['birth_year as year', 'birth_month as month'])
      .where('user_id', '=', userId)
      .executeTakeFirst();
    if (!isAdult(birth ?? null, localTime(now, config.clock.timezone), AGE_RULES.adultAge))
      return refuse('ADULTS_ONLY', 'Purchases are reserved to adult accounts.');
    const offer = config.shop?.offers.find((candidate) => candidate.id === input.offerId);
    if (!offer) return refuse('OFFER_NOT_FOUND', 'Unknown offer.');
    if (offer.priceCents !== input.priceCents)
      return refuse('PRICE_CHANGED', 'The price of this offer has changed.');
    // Verrou du compte (#1317) : deux achats du même compte, sous deux clés, s'ordonnent ; le second voit la commande ou
    // le droit laissé par le premier (lecture validée, fixée par le registre). Graine propre : ni le registre des
    // commandes (0) ni les droits (752) ne la partagent.
    await sql`select pg_advisory_xact_lock(hashtextextended(${`shop:${userId}`}, 1317))`.execute(
      trx,
    );
    // Commandes ouvertes ou en échec du compte, verrouillées avant de relire ses droits : un avis qui en paie une en même
    // temps (`applyPaymentNotice`, même verrou de ligne) passe d'abord, et les droits qu'il accorde sont relus ensuite.
    const pending = await trx
      .selectFrom('game.shop_orders')
      .select(['id', 'status', 'offer_id', 'price_cents', 'grants', 'duration_days', 'provider'])
      .where('user_id', '=', userId)
      .where('status', 'in', ['open', 'failed'])
      .orderBy('id')
      .forUpdate()
      .execute();
    const grants = [...new Set(offer.grants)];
    if (offer.durationDays === null) {
      // Un droit sans fin en cours a commencé et n'a ni fin ni retrait. Début lu à l'horloge : un droit accordé par une
      // transaction validée pendant l'attente du verrou date d'après `now()`.
      const owned = await trx
        .selectFrom('game.entitlements')
        .select('entitlement')
        .distinct()
        .where('user_id', '=', userId)
        .where('entitlement', 'in', grants)
        .where('ends_at', 'is', null)
        .where('revoked_at', 'is', null)
        .where('starts_at', '<=', sql<Date>`clock_timestamp()`)
        .execute();
      if (owned.length === grants.length)
        return refuse('ALREADY_OWNED', 'Every entitlement of this offer is already owned.');
    } else {
      // Un abonnement court tant qu'une période de sa commande, en cours ou à venir, n'est pas finie ; résilié, il laisse
      // souscrire de nouveau (les périodes se suivent, #752).
      const subscribed = await trx
        .selectFrom('game.shop_orders as o')
        .select('o.id')
        .where('o.user_id', '=', userId)
        .where('o.status', '=', 'paid')
        .where('o.duration_days', 'is not', null)
        .where('o.cancelled_at', 'is', null)
        .where(sql<boolean>`o.grants && ${grants}::text[]`)
        .where(({ exists, selectFrom }) =>
          exists(
            selectFrom('game.entitlements as e')
              .select('e.id')
              .whereRef('e.order_id', '=', 'o.id')
              .where('e.ends_at', '>', sql<Date>`now()`),
          ),
        )
        .executeTakeFirst();
      if (subscribed)
        return refuse('ALREADY_SUBSCRIBED', 'A subscription to this offer is already running.');
    }
    // Une commande ouverte de la même offre, aux conditions en vigueur et chez le même fournisseur, est reprise : son
    // paiement accordera l'offre une fois. Une commande aux conditions d'avant (prix changé depuis) n'est pas reprise :
    // le joueur paie le prix vu.
    const sortedGrants = [...offer.grants].sort().join(',');
    const open = pending.find(
      (candidate) =>
        candidate.status === 'open' &&
        candidate.offer_id === offer.id &&
        Number(candidate.price_cents) === offer.priceCents &&
        (candidate.duration_days === null ? null : Number(candidate.duration_days)) ===
          offer.durationDays &&
        candidate.provider === provider.name &&
        [...candidate.grants].sort().join(',') === sortedGrants,
    );
    if (open) {
      const checkoutUrl = await provider.checkoutUrl({
        orderId: open.id,
        offerId: offer.id,
        amountCents: offer.priceCents,
      });
      return { ok: true, data: { orderId: open.id, checkoutUrl } };
    }
    const order = await trx
      .insertInto('game.shop_orders')
      .values({
        user_id: userId,
        offer_id: offer.id,
        price_cents: offer.priceCents,
        grants: [...offer.grants],
        duration_days: offer.durationDays,
        provider: provider.name,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    const checkoutUrl = await provider.checkoutUrl({
      orderId: order.id,
      offerId: offer.id,
      amountCents: offer.priceCents,
    });
    emit({
      type: 'ShopOrderOpened',
      payload: { orderId: order.id, userId, offerId: offer.id, priceCents: offer.priceCents },
    });
    return { ok: true, data: { orderId: order.id, checkoutUrl } };
  },
});
