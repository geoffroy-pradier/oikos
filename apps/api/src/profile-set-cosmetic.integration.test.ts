import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  buy,
  db,
  gameValues,
  newCity,
  newHouse,
  owner,
  readAs,
  send,
} from './cosmetics.integration-fixtures';

// Choix d'un cosmétique (#753), contre Supabase local : refusé sans le droit ou hors de sa période, accordé par l'avis
// du fournisseur, vu des autres maisons du monde, sans changer aucune valeur du jeu.
afterAll(() => Promise.all([db.destroy(), owner.destroy()]));

let cityId = '';
beforeAll(async () => {
  ({ cityId } = await newCity());
});
const chosenOf = (houseId: string) =>
  owner
    .selectFrom('game.house_cosmetics')
    .select(['blazon', 'frame'])
    .where('house_id', '=', houseId)
    .executeTakeFirst();
const eventsOf = async (houseId: string) =>
  (
    await sql<{ payload: unknown }>`select payload from game.domain_events
      where type = 'CosmeticChosen' and payload->>'houseId' = ${houseId} order by seq`.execute(
      owner,
    )
  ).rows.map((row) => row.payload);

/** Déplace la période d'un droit, garde levée le temps de l'écriture : en jeu, un droit ne change jamais. */
const shift = (user: string, entitlement: string, starts: string, ends: string | null) =>
  owner.transaction().execute(async (trx) => {
    await sql`alter table game.entitlements disable trigger entitlements_guard`.execute(trx);
    await sql`update game.entitlements set starts_at = now() + ${starts}::interval,
      ends_at = now() + ${ends}::interval where user_id = ${user} and entitlement = ${entitlement}`.execute(
      trx,
    );
    await sql`alter table game.entitlements enable trigger entitlements_guard`.execute(trx);
  });

describe('profile.setCosmetic (#753)', () => {
  it('refusé sans le droit ; après l’achat payé, porté et vu du monde ; aucune valeur du jeu ne change', async () => {
    const alice = await newHouse(cityId, 'Alcmeonides');
    const bob = await newHouse(cityId, 'Philaides');
    const elsewhere = await newHouse((await newCity()).cityId, 'Cypselides');
    const before = await gameValues();
    const star = { slot: 'blazon', cosmetic: 'blazon_star' };
    expect(await send(alice.user, 'profile.setCosmetic', star)).toMatchObject({
      status: 409,
      body: { error: { code: 'NOT_OWNED' } },
    });
    expect(await chosenOf(alice.houseId)).toBeUndefined();
    // Un autre cosmétique, ou l'abonnement, ne donnent pas ce droit-là.
    await buy(alice.user, 'frame_laurel', 200);
    await buy(alice.user, 'patron_month', 499);
    expect((await send(alice.user, 'profile.setCosmetic', star)).body.error?.code).toBe(
      'NOT_OWNED',
    );

    await buy(alice.user, 'blazon_star', 300);
    expect(await send(alice.user, 'profile.setCosmetic', star)).toMatchObject({
      status: 200,
      body: { ok: true, data: { houseId: alice.houseId, ...star } },
    });
    expect(await chosenOf(alice.houseId)).toEqual({ blazon: 'blazon_star', frame: null });
    expect(await eventsOf(alice.houseId)).toEqual([{ houseId: alice.houseId, ...star }]);
    // Bob, du même monde, le voit par la vue publique ; un compte d'un autre monde, non.
    const query = `select house_id, blazon, frame from public.house_cosmetics where house_id = '${alice.houseId}'`;
    expect(await readAs(bob.user, query)).toEqual([
      { house_id: alice.houseId, blazon: 'blazon_star', frame: null },
    ]);
    expect(await readAs(elsewhere.user, query)).toEqual([]);
    // Trois achats payés et un choix : rien, dans toute la base, au grand livre, aux stocks, à la Timè, la Charis, l'Hybris.
    expect(await gameValues()).toBe(before);
  });

  it('un droit expiré ou pas encore commencé ne se porte pas ; en cours, si', async () => {
    const { user, houseId } = await newHouse(cityId, 'Kerykes');
    await buy(user, 'frame_gilded', 200);
    await buy(user, 'blazon_lyre', 300);
    await shift(user, 'frame_gilded', '-2 days', '-1 day');
    await shift(user, 'blazon_lyre', '1 day', null);
    const gilded = { slot: 'frame', cosmetic: 'frame_gilded' };
    for (const input of [gilded, { slot: 'blazon', cosmetic: 'blazon_lyre' }])
      expect(await send(user, 'profile.setCosmetic', input)).toMatchObject({
        status: 409,
        body: { error: { code: 'NOT_OWNED' } },
      });
    expect(await chosenOf(houseId)).toBeUndefined();
    await shift(user, 'frame_gilded', '-2 days', '1 day');
    expect((await send(user, 'profile.setCosmetic', gilded)).body.ok).toBe(true);
  });
});
