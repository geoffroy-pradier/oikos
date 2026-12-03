import { randomUUID } from 'node:crypto';
import type { PaymentNotice } from '@oikos/payments';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  app,
  buy,
  db,
  gameValues,
  newCity,
  newHouse,
  notify,
  owner,
  payments,
  readAs,
  send,
} from './cosmetics.integration-fixtures';

// Avis de remboursement du fournisseur (#754), contre Supabase local : il retire les droits de la commande payée une
// seule fois, même rejoué ou doublé en même temps ; un abonnement remboursé finit aussitôt, le cosmétique choisi d'un
// droit retiré est vidé, l'ornement d'un don disparaît ; aucune valeur du jeu ne change.
afterAll(() => Promise.all([db.destroy(), owner.destroy()]));

let cityId = '';
beforeAll(async () => {
  ({ cityId } = await newCity());
});
/** Un avis signé, d'identifiant donné, remis à la route d'avis. */
async function deliver(notice: PaymentNotice) {
  const { body, signature } = payments.signNotice(notice, new Date());
  const res = await app.request('/api/payments/fake/notices', {
    method: 'POST',
    headers: { 'content-type': 'application/json', [payments.signatureHeader]: signature },
    body,
  });
  return ((await res.json()) as { data?: { outcome: string } }).data?.outcome;
}
const refund = (orderId: string, amountCents: number, id = `evt_${randomUUID()}`) =>
  deliver({ id, kind: 'payment.refunded', orderId, amountCents, currency: 'EUR' });
const statusOf = async (orderId: string) =>
  (
    await owner
      .selectFrom('game.shop_orders')
      .select('status')
      .where('id', '=', orderId)
      .executeTakeFirstOrThrow()
  ).status;
/** Périodes en cours d'un droit du compte, et périodes retirées. */
const rightsOf = async (user: string, entitlement: string) =>
  (
    await sql<{ current: string; revoked: string }>`select
      count(*) filter (where starts_at <= now() and (ends_at is null or ends_at > now())) as current,
      count(*) filter (where revoked_at is not null) as revoked
      from game.entitlements where user_id = ${user} and entitlement = ${entitlement}`.execute(
      owner,
    )
  ).rows[0];
const refundedEvents = async (orderId: string) =>
  (
    await sql<{ type: string; payload: unknown }>`select type, payload from game.domain_events
      where payload->>'orderId' = ${orderId} and type in ('ShopOrderRefunded', 'CityOrnamentRemoved')
      order by type`.execute(owner)
  ).rows;
const chosenOf = (houseId: string) =>
  owner
    .selectFrom('game.house_cosmetics')
    .select(['blazon', 'frame'])
    .where('house_id', '=', houseId)
    .executeTakeFirst();

describe('avis de remboursement (#754)', () => {
  it('un abonnement remboursé finit aussitôt, renouvellements compris ; rejoué ou doublé, rien de plus', async () => {
    const alice = await newHouse(cityId, 'Alcmeonides');
    const orderId = await buy(alice.user, 'patron_month', 499);
    expect((await notify(orderId, 499, 'renewal.succeeded')).data?.outcome).toBe('applied');
    expect(await rightsOf(alice.user, 'patron')).toEqual({ current: '1', revoked: '0' });
    const before = await gameValues();
    const id = `evt_${randomUUID()}`;
    expect(await refund(orderId, 499, id)).toBe('applied');
    expect(await statusOf(orderId)).toBe('refunded');
    expect(await rightsOf(alice.user, 'patron')).toEqual({ current: '0', revoked: '2' });
    expect(await refund(orderId, 499, id)).toBe('replayed');
    expect(await refund(orderId, 499)).toBe('ignored');
    // Remboursé, l'abonnement ne se renouvelle plus ni ne se résilie.
    expect((await notify(orderId, 499, 'renewal.succeeded')).data?.outcome).toBe('ignored');
    expect((await send(alice.user, 'shop.cancelSubscription', {})).body.error?.code).toBe(
      'NO_SUBSCRIPTION',
    );
    expect(await rightsOf(alice.user, 'patron')).toEqual({ current: '0', revoked: '2' });
    expect(await refundedEvents(orderId)).toEqual([
      {
        type: 'ShopOrderRefunded',
        payload: { orderId, userId: alice.user, revoked: ['patron'] },
      },
    ]);
    expect(await gameValues()).toBe(before);
  });

  it('un abonnement résilié puis remboursé perd sa résiliation ; la ligne reste pour le rejeu des migrations', async () => {
    // Laissée en base : le job « Replay migrations on data » de `ci` rejoue 20261201002400 sur elle.
    const { user } = await newHouse(cityId, 'Aiakides');
    const orderId = await buy(user, 'patron_month', 499);
    expect((await send(user, 'shop.cancelSubscription', {})).status).toBe(200);
    expect(await refund(orderId, 499)).toBe('applied');
    const order = await owner
      .selectFrom('game.shop_orders')
      .select(['status', 'cancelled_at', 'refunded_at'])
      .where('id', '=', orderId)
      .executeTakeFirstOrThrow();
    expect([order.status, order.cancelled_at, order.refunded_at !== null]).toEqual([
      'refunded',
      null,
      true,
    ]);
    expect(await rightsOf(user, 'patron')).toEqual({ current: '0', revoked: '1' });
  });

  it('doublé en même temps, par le même avis ou par deux avis, il ne s’applique qu’une fois', async () => {
    const { user } = await newHouse(cityId, 'Philaides');
    const [first, second] = [
      await buy(user, 'patron_month', 499),
      await buy(user, 'blazon_star', 300),
    ];
    const id = `evt_${randomUUID()}`;
    const same = await Promise.all([refund(first, 499, id), refund(first, 499, id)]);
    expect(same.sort()).toEqual(['applied', 'replayed']);
    const twice = await Promise.all([
      refund(second, 300),
      refund(second, 300),
      refund(second, 300),
    ]);
    expect(twice.sort()).toEqual(['applied', 'ignored', 'ignored']);
    expect(await rightsOf(user, 'patron')).toEqual({ current: '0', revoked: '1' });
    expect(await rightsOf(user, 'blazon_star')).toEqual({ current: '0', revoked: '1' });
    expect((await refundedEvents(first)).length + (await refundedEvents(second)).length).toBe(2);
  });

  it('refusé hors d’une commande payée, à un autre montant, ou sans commande', async () => {
    const { user } = await newHouse(cityId, 'Cypselides');
    const open = await send<{ orderId: string }>(user, 'shop.checkout', {
      offerId: 'frame_laurel',
      priceCents: 200,
    });
    const openId = open.body.data?.orderId ?? '';
    expect(await refund(openId, 200)).toBe('ignored');
    expect(await statusOf(openId)).toBe('open');
    const paid = await buy(user, 'frame_laurel', 200);
    expect(await refund(paid, 199)).toBe('ignored');
    expect(await rightsOf(user, 'frame_laurel')).toEqual({ current: '1', revoked: '0' });
    expect(await refund(randomUUID(), 200)).toBe('ignored');
  });

  it('le cosmétique choisi d’un droit retiré est vidé, sauf si une autre commande le donne encore', async () => {
    const { user, houseId } = await newHouse(cityId, 'Bacchiades');
    // Une commande du cadre en échec, que le fournisseur encaissera plus tard (#752) : le cadre sera payé deux fois, le
    // second achat d'un droit en cours étant refusé à la commande (#1317).
    const late =
      (
        await send<{ orderId: string }>(user, 'shop.checkout', {
          offerId: 'frame_laurel',
          priceCents: 200,
        })
      ).body.data?.orderId ?? '';
    expect((await notify(late, 200, 'payment.failed')).data?.outcome).toBe('applied');
    const [star, laurel] = [
      await buy(user, 'blazon_star', 300),
      await buy(user, 'frame_laurel', 200),
    ];
    const both = await send(user, 'profile.setCosmetic', {
      slot: 'blazon',
      cosmetic: 'blazon_star',
    });
    expect(both.status).toBe(200);
    await send(user, 'profile.setCosmetic', { slot: 'frame', cosmetic: 'frame_laurel' });
    expect(await refund(star, 300)).toBe('applied');
    expect(await chosenOf(houseId)).toEqual({ blazon: null, frame: 'frame_laurel' });
    const again = await send(user, 'profile.setCosmetic', {
      slot: 'blazon',
      cosmetic: 'blazon_star',
    });
    expect(again.body.error?.code).toBe('NOT_OWNED');
    // Acheté deux fois, le cadre reste porté quand une seule commande est remboursée.
    expect((await notify(late, 200)).data?.outcome).toBe('applied');
    expect(await refund(laurel, 200)).toBe('applied');
    expect(await chosenOf(houseId)).toEqual({ blazon: null, frame: 'frame_laurel' });
  });

  it('un choix simultané du cosmétique remboursé ne survit pas au retrait', async () => {
    for (const name of ['Eumolpides', 'Lykomides', 'Phytalides', 'Boutades']) {
      const { user, houseId } = await newHouse(cityId, name);
      const orderId = await buy(user, 'blazon_lyre', 300);
      const [chosen, outcome] = await Promise.all([
        send(user, 'profile.setCosmetic', { slot: 'blazon', cosmetic: 'blazon_lyre' }),
        refund(orderId, 300),
      ]);
      expect(outcome).toBe('applied');
      expect([200, 409]).toContain(chosen.status);
      expect((await chosenOf(houseId))?.blazon ?? null).toBeNull();
    }
  });

  it('l’ornement d’un don remboursé disparaît de la cité, une fois', async () => {
    const alice = await newHouse(cityId, 'Gephyraioi');
    const bob = await newHouse(cityId, 'Kerykes');
    const donation = await send<{ orderId: string }>(alice.user, 'shop.donate', {
      amountCents: 1_500,
      ornament: 'stele',
      signed: true,
    });
    const orderId = donation.body.data?.orderId ?? '';
    expect((await notify(orderId, 1_500)).data?.outcome).toBe('applied');
    const seen = () =>
      readAs<{ ornament: string }>(
        bob.user,
        `select ornament from public.city_ornaments where donor_house_id = '${alice.houseId}'`,
      );
    expect(await seen()).toEqual([{ ornament: 'stele' }]);
    const before = await gameValues();
    expect(await refund(orderId, 1_500)).toBe('applied');
    expect(await seen()).toEqual([]);
    expect(await refund(orderId, 1_500)).toBe('ignored');
    expect(await refundedEvents(orderId)).toEqual([
      { type: 'CityOrnamentRemoved', payload: { orderId, cityId, ornament: 'stele' } },
      { type: 'ShopOrderRefunded', payload: { orderId, userId: alice.user, revoked: [] } },
    ]);
    expect(await gameValues()).toBe(before);
  });
});
