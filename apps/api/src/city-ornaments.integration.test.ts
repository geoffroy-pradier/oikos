import { randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  app,
  db,
  houseValues,
  newCity,
  newHouse,
  notify,
  owner,
  payments,
  readAs,
  send,
} from './cosmetics.integration-fixtures';

// Pose de l'ornement d'un don (#753), contre Supabase local : l'avis du fournisseur qui paie le don pose l'ornement une
// fois, même rejoué ou doublé en même temps ; vu de tout le monde du donateur, signé ou anonyme, sans montant ; aucune
// valeur du jeu ne change.
afterAll(() => Promise.all([db.destroy(), owner.destroy()]));

let cityId = '';
let bob = { user: '', houseId: '' };
beforeAll(async () => {
  ({ cityId } = await newCity());
  bob = await newHouse(cityId, 'Philaides');
});
async function donate(
  user: string,
  input: { amountCents: number; ornament: string; signed: boolean },
) {
  const reply = await send<{ orderId: string }>(user, 'shop.donate', input);
  return reply.body.data?.orderId ?? '';
}
const ornamentOf = (orderId: string) =>
  owner
    .selectFrom('game.city_ornaments')
    .select(['ornament', 'signed_by', 'placed_at'])
    .where('order_id', '=', orderId)
    .executeTakeFirstOrThrow();
const eventsOf = async (orderId: string) =>
  (
    await sql<{ type: string; payload: unknown }>`select type, payload from game.domain_events
      where payload->>'orderId' = ${orderId} order by type`.execute(owner)
  ).rows;
/** L'ornement d'un don, tel qu'un joueur le lit par la vue publique (le don ne s'y lit pas : relu par le propriétaire). */
const seenBy = async (user: string, orderId: string) => {
  const { id } = await owner
    .selectFrom('game.city_ornaments')
    .select('id')
    .where('order_id', '=', orderId)
    .executeTakeFirstOrThrow();
  return readAs(
    user,
    `select city_id, ornament, donor_house_id from public.city_ornaments where id = '${id}'`,
  );
};

describe('pose de l’ornement d’un don (#753)', () => {
  it('payé, le don pose son ornement signé, vu du monde, sans montant ni droit ; aucune valeur ne change', async () => {
    const alice = await newHouse(cityId, 'Alcmeonides');
    const before = await houseValues(alice.houseId);
    const orderId = await donate(alice.user, {
      amountCents: 4_200,
      ornament: 'statue',
      signed: true,
    });
    expect(await seenBy(bob.user, orderId)).toEqual([]);
    expect((await notify(orderId, 4_200)).data?.outcome).toBe('applied');
    expect(await ornamentOf(orderId)).toMatchObject({
      ornament: 'statue',
      signed_by: alice.houseId,
    });
    expect(await seenBy(bob.user, orderId)).toEqual([
      { city_id: cityId, ornament: 'statue', donor_house_id: alice.houseId },
    ]);
    const elsewhere = await newHouse((await newCity()).cityId, 'Cypselides');
    expect(await seenBy(elsewhere.user, orderId)).toEqual([]);
    // Par nature : les événements d'une même transaction n'ont pas d'ordre garanti par leur identifiant.
    expect(await eventsOf(orderId)).toEqual([
      {
        type: 'CityOrnamentPlaced',
        payload: { orderId, cityId, ornament: 'statue', donorHouseId: alice.houseId },
      },
      expect.objectContaining({ type: 'ShopOrderOpened' }),
      { type: 'ShopOrderSettled', payload: { orderId, userId: alice.user, status: 'paid' } },
    ]);
    const granted = await owner
      .selectFrom('game.entitlements')
      .select('id')
      .where('order_id', '=', orderId)
      .execute();
    expect(granted).toEqual([]);
    expect(await houseValues(alice.houseId)).toBe(before);
  });

  it('un don anonyme ne nomme pas son donateur', async () => {
    const { user } = await newHouse(cityId, 'Bacchiades');
    const orderId = await donate(user, { amountCents: 100, ornament: 'fountain', signed: false });
    await notify(orderId, 100);
    expect(await seenBy(bob.user, orderId)).toEqual([
      { city_id: cityId, ornament: 'fountain', donor_house_id: null },
    ]);
  });

  it('un don refusé ou d’un autre montant ne pose rien', async () => {
    const { user } = await newHouse(cityId, 'Eumolpides');
    const refused = await donate(user, { amountCents: 500, ornament: 'stele', signed: true });
    expect((await notify(refused, 500, 'payment.failed')).data?.outcome).toBe('applied');
    const other = await donate(user, { amountCents: 500, ornament: 'stele', signed: true });
    expect((await notify(other, 501)).data?.outcome).toBe('ignored');
    for (const orderId of [refused, other]) {
      expect((await ornamentOf(orderId)).placed_at).toBeNull();
      expect(await seenBy(bob.user, orderId)).toEqual([]);
    }
  });

  it('rejoué ou doublé en même temps, l’avis ne pose l’ornement qu’une fois', async () => {
    const { user } = await newHouse(cityId, 'Gephyraioi');
    const orderId = await donate(user, { amountCents: 900, ornament: 'stele', signed: true });
    const signed = payments.signNotice(
      {
        id: `evt_${randomUUID()}`,
        kind: 'payment.succeeded',
        orderId,
        amountCents: 900,
        currency: 'EUR',
      },
      new Date(),
    );
    const deliver = () =>
      app.request('/api/payments/fake/notices', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          [payments.signatureHeader]: signed.signature,
        },
        body: signed.body,
      });
    const outcome = async (res: Response | Promise<Response>) =>
      ((await (await res).json()) as { data: { outcome: string } }).data.outcome;
    // Le même avis deux fois, et un autre avis de paiement du même don : un seul s'applique, sous le verrou du don.
    const outcomes = await Promise.all([
      outcome(deliver()),
      outcome(deliver()),
      notify(orderId, 900).then((reply) => reply.data?.outcome),
    ]);
    expect(outcomes.sort()).toEqual(['applied', 'ignored', 'replayed']);
    const placed = (await eventsOf(orderId)).filter((event) => event.type === 'CityOrnamentPlaced');
    expect(placed).toHaveLength(1);
    expect((await ornamentOf(orderId)).placed_at).not.toBeNull();
  });
});
