import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import {
  balanceOf,
  db,
  ELAIA,
  eventsAbout,
  KALLISTE,
  lease,
  leasesOf,
  listingsOf,
  newOwner,
  newPlayer,
  offerLease,
  owner,
  send,
} from './property.integration-fixtures';
import { sql } from 'kysely';

// Baux entre maisons, contre Supabase local. Chaque test fonde ses maisons et ses biens.
afterAll(() => Promise.all([db.destroy(), owner.destroy()]));
const codeOf = (reply: { body: { error?: { code: string } } }) => reply.body.error?.code;
const endLease = (user: string, leaseId: string) => send(user, 'property.endLease', { leaseId });

/** Alice possède un bien qu'elle offre à la location à `rent` oboles par jour. */
async function offered(rent = 15, cityId: string = KALLISTE) {
  const alice = await newOwner(cityId);
  expect((await offerLease(alice.user, alice.propertyId, rent)).status).toBe(200);
  return alice;
}

describe('property.lease', () => {
  it('Bob loue au loyer vu, sans rien payer à la signature ; le bien loué ne s’offre plus', async () => {
    const alice = await offered(15, ELAIA);
    const bob = await newPlayer(KALLISTE);
    const balances = [await balanceOf(alice.houseId), await balanceOf(bob.houseId)];
    const key = randomUUID();
    const signed = await lease(bob.user, alice.propertyId, 15, key);
    expect(signed).toMatchObject({
      status: 200,
      body: {
        data: { propertyId: alice.propertyId, cityId: ELAIA, sizeId: 'townhouse', rentOboles: 15 },
      },
    });
    const leaseId = signed.body.data.leaseId as string;
    const terms = { id: leaseId, landlord: alice.houseId, tenant: bob.houseId, rent: 15 };
    expect(await leasesOf(alice.propertyId)).toEqual([
      { ...terms, requested_by: null, ended_day: null, end_reason: null },
    ]);
    expect((await listingsOf(alice.propertyId)).map((row) => row.outcome)).toEqual(['leased']);
    expect(await eventsAbout('LeaseStarted', leaseId)).toEqual([
      {
        leaseId,
        propertyId: alice.propertyId,
        landlordHouseId: alice.houseId,
        tenantHouseId: bob.houseId,
        cityId: ELAIA,
        rentOboles: 15,
      },
    ]);
    expect(await lease(bob.user, alice.propertyId, 15, key)).toEqual(signed);
    expect([await balanceOf(alice.houseId), await balanceOf(bob.houseId)]).toEqual(balances);
    expect(codeOf(await offerLease(alice.user, alice.propertyId, 16))).toBe('PROPERTY_LEASED');
    const sale = { propertyId: alice.propertyId, priceOboles: 9_000 };
    expect(codeOf(await send(alice.user, 'property.listForSale', sale))).toBe('PROPERTY_LEASED');
    expect(codeOf(await lease(bob.user, alice.propertyId, 15))).toBe('PROPERTY_NOT_FOR_LEASE');
  });

  it('deux maisons louent à la fois le même bien : un seul bail', async () => {
    const alice = await offered();
    const [bob, chloe] = await Promise.all([newPlayer(KALLISTE), newPlayer(ELAIA)]);
    const replies = await Promise.all([bob, chloe].map((p) => lease(p.user, alice.propertyId, 15)));
    expect(replies.map((reply) => codeOf(reply) ?? reply.status).sort()).toEqual([
      200,
      'PROPERTY_NOT_FOR_LEASE',
    ]);
    const winner = replies[0]?.status === 200 ? bob : chloe;
    expect((await leasesOf(alice.propertyId)).map((row) => row.tenant)).toEqual([winner.houseId]);
  });

  it('une location et le retrait de l’offre à la fois : l’un ou l’autre, jamais les deux', async () => {
    const alice = await offered();
    const bob = await newPlayer(KALLISTE);
    const [signed, withdrawn] = await Promise.all([
      lease(bob.user, alice.propertyId, 15),
      send(alice.user, 'property.withdrawOffer', { propertyId: alice.propertyId }),
    ]);
    const leased = signed.status === 200;
    expect([leased, withdrawn.status === 200]).toContainEqual(true);
    expect(leased && withdrawn.status === 200).toBe(false);
    expect(codeOf(leased ? withdrawn : signed)).toBe(
      leased ? 'PROPERTY_NOT_LISTED' : 'PROPERTY_NOT_FOR_LEASE',
    );
    expect(await leasesOf(alice.propertyId)).toHaveLength(leased ? 1 : 0);
    expect((await listingsOf(alice.propertyId)).map((row) => row.outcome)).toEqual([
      leased ? 'leased' : 'withdrawn',
    ]);
  });

  it('une trésorerie qui ne couvre pas un jour de loyer ne signe rien ; au loyer près, elle signe (#1097)', async () => {
    const alice = await offered(15);
    const bob = await newPlayer(KALLISTE);
    // Bob ne garde que 14 oboles : le reste part au puits de l'entretien, posé par le propriétaire de la base.
    const keep = async (oboles: number) =>
      sql`with entry as (insert into game.ledger_entries (world_id, kind)
          select world_id, 'test.drain' from game.houses where id = ${bob.houseId} returning id, world_id)
        insert into game.ledger_lines (entry_id, account_id, amount)
        select entry.id, a.id, case when a.kind = 'house' then -(b.balance - ${oboles}) else b.balance - ${oboles} end
        from entry, game.accounts a, game.accounts b
        where b.house_id = ${bob.houseId} and b.kind = 'house' and a.world_id = entry.world_id
          and (a.id = b.id or a.system_key = 'sink_upkeep')`.execute(owner);
    await keep(14);
    expect(await balanceOf(bob.houseId)).toBe(14);
    expect(await lease(bob.user, alice.propertyId, 15)).toMatchObject({
      status: 409,
      body: { error: { code: 'INSUFFICIENT_FUNDS' } },
    });
    expect(await leasesOf(alice.propertyId)).toEqual([]);
    expect((await listingsOf(alice.propertyId)).map((row) => row.outcome)).toEqual([null]);
    // Rendu à 15 oboles, exactement un jour de loyer : le bail est signé, sans rien prélever.
    await sql`with entry as (insert into game.ledger_entries (world_id, kind)
        select world_id, 'test.seed' from game.houses where id = ${bob.houseId} returning id, world_id)
      insert into game.ledger_lines (entry_id, account_id, amount)
      select entry.id, a.id, case when a.kind = 'house' then 1 else -1 end from entry, game.accounts a
      where a.world_id = entry.world_id and (a.house_id = ${bob.houseId} or a.system_key = 'faucet_starting_grant')`.execute(
      owner,
    );
    expect((await lease(bob.user, alice.propertyId, 15)).status).toBe(200);
    expect(await balanceOf(bob.houseId)).toBe(15);
  });

  it('une offre d’avant le plafond du loyer (#1097) qui le dépasse ne se loue plus', async () => {
    const alice = await newOwner(KALLISTE);
    const bob = await newPlayer(KALLISTE);
    // L'offre, posée sans les déclencheurs, comme avant le plafond.
    await owner.transaction().execute(async (trx) => {
      await sql`set local session_replication_role = replica`.execute(trx);
      await sql`insert into game.property_listings (world_id, property_id, house_id, kind, price_oboles)
        select world_id, id, owner_house_id, 'lease', 40 from game.properties where id = ${alice.propertyId}`.execute(
        trx,
      );
    });
    expect(await lease(bob.user, alice.propertyId, 40)).toMatchObject({
      status: 409,
      body: { error: { code: 'RENT_TOO_HIGH' } },
    });
    expect(await leasesOf(alice.propertyId)).toEqual([]);
    expect((await listingsOf(alice.propertyId)).map((row) => row.outcome)).toEqual([null]);
  });

  it('refus sans bail : loyer changé, son propre bien, offre de vente, bien inconnu', async () => {
    const alice = await offered(15);
    const bob = await newPlayer(KALLISTE);
    expect(codeOf(await lease(bob.user, alice.propertyId, 14))).toBe('PRICE_CHANGED');
    expect(codeOf(await lease(alice.user, alice.propertyId, 15))).toBe('OWN_PROPERTY');
    const seller = await newOwner(KALLISTE);
    const sale = { propertyId: seller.propertyId, priceOboles: 15 };
    expect((await send(seller.user, 'property.listForSale', sale)).status).toBe(200);
    expect(codeOf(await lease(bob.user, seller.propertyId, 15))).toBe('PROPERTY_NOT_FOR_LEASE');
    expect(codeOf(await lease(bob.user, randomUUID(), 15))).toBe('PROPERTY_NOT_FOUND');
    expect([...(await leasesOf(alice.propertyId)), ...(await leasesOf(seller.propertyId))]).toEqual(
      [],
    );
  });
});

describe('property.endLease', () => {
  it('l’une ou l’autre partie demande la fin, une fois ; le bail court jusqu’à la clôture', async () => {
    const alice = await offered();
    const [bob, chloe] = await Promise.all([newPlayer(KALLISTE), newPlayer(KALLISTE)]);
    const leaseId = (await lease(bob.user, alice.propertyId, 15)).body.data.leaseId as string;
    expect(codeOf(await endLease(chloe.user, leaseId))).toBe('LEASE_NOT_FOUND');
    expect(codeOf(await endLease(chloe.user, randomUUID()))).toBe('LEASE_NOT_FOUND');
    const ending = await endLease(bob.user, leaseId);
    expect(ending).toMatchObject({
      status: 200,
      body: { data: { leaseId, propertyId: alice.propertyId, requestedBy: 'tenant' } },
    });
    expect(codeOf(await endLease(alice.user, leaseId))).toBe('LEASE_ENDING');
    expect(await leasesOf(alice.propertyId)).toMatchObject([
      { requested_by: 'tenant', ended_day: null, end_reason: null },
    ]);
    expect(await eventsAbout('LeaseEndRequested', leaseId)).toEqual([
      {
        leaseId,
        propertyId: alice.propertyId,
        landlordHouseId: alice.houseId,
        tenantHouseId: bob.houseId,
        requestedBy: 'tenant',
      },
    ]);
    // Le propriétaire peut aussi la demander, sur un autre bail.
    const other = await offered();
    const otherId = (await lease(chloe.user, other.propertyId, 15)).body.data.leaseId as string;
    expect((await endLease(other.user, otherId)).body.data).toMatchObject({
      requestedBy: 'landlord',
    });
  });
});
