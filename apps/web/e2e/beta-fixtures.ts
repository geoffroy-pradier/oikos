import { randomUUID } from 'node:crypto';
import { createConfigLoader } from '@oikos/config';
import { IDEMPOTENCY_HEADER } from '@oikos/contracts';
import { createDb } from '@oikos/db';
import { bottomryArrivals, voyageArrivals } from '@oikos/engine';
import { createRng } from '@oikos/sim';
import { expect, type Page } from '@playwright/test';
import { sql } from 'kysely';
import { inTransaction, WORLD_ID } from './city-fixtures';

// Jeu d'essai du parcours de la bêta (#766). Les cités sont celles du monde du seed (douze) ; le parcours n'écrit que
// dans Agrotera, Phrourion et Chalkeia, où aucune autre suite ne joue (Kallistè est partagée, Delphis porte les
// scénarios d'archonte, Emporion les notifications). Les gardes de la base sont levées le temps d'une transaction,
// comme pour la charge d'archonte de `city-fixtures.ts` : un état qui demanderait des jours de jeu est posé tel que le
// moteur l'écrirait.
export const AGROTERA_ID = '01900000-0000-7000-8000-000000000124';
export const PHROURION_ID = '01900000-0000-7000-8000-000000000125';

const db = () => createDb(process.env['DATABASE_URL'] ?? '');
const own = <T>(run: (conn: ReturnType<typeof db>) => Promise<T>) => {
  const conn = db();
  return run(conn).finally(() => conn.destroy());
};

/** Monnaie de plus pour la maison, par une écriture du grand livre depuis le robinet des récompenses. */
export const fund = (houseName: string, oboles: number) =>
  inTransaction(async (trx) => {
    const { rows } = await sql<{
      id: string;
    }>`insert into game.ledger_entries (world_id, kind, meta)
      values (${WORLD_ID}, 'e2e.fund', '{}') returning id`.execute(trx);
    await sql`insert into game.ledger_lines (entry_id, account_id, amount)
      select ${rows[0]?.id}, a.id, case when a.kind = 'system' then ${-oboles}::bigint else ${oboles}::bigint end
      from game.accounts a where a.world_id = ${WORLD_ID} and (a.system_key = 'faucet_rewards'
        or a.house_id = (select id from game.houses where name = ${houseName}) and a.kind = 'house')`.execute(
      trx,
    );
  });

/** Pose des unités produites dans l'entrepôt de la maison, dans la cité. */
export const give = (houseName: string, goodId: string, quantity: number, cityId: string) =>
  inTransaction(async (trx) => {
    const { rows } = await sql<{
      id: string;
    }>`select id from game.houses where name = ${houseName}`.execute(trx);
    await sql`insert into game.inventories (world_id, house_id, city_id, good_id)
      values (${WORLD_ID}, ${rows[0]?.id}, ${cityId}, ${goodId}) on conflict do nothing`.execute(
      trx,
    );
    await sql`insert into game.stock_ledger (world_id, good_id, quantity, from_system, to_inventory_id, kind)
      select world_id, good_id, ${quantity}, 'production', id, 'test' from game.inventories
      where house_id = ${rows[0]?.id} and city_id = ${cityId} and good_id = ${goodId}`.execute(trx);
  });

/** Identifiant de la maison nommée. */
export const houseId = (name: string) =>
  inTransaction(async (trx) => {
    const { rows } = await sql<{
      id: string;
    }>`select id from game.houses where name = ${name}`.execute(trx);
    if (!rows[0]) throw new Error(`Maison ${name} introuvable`);
    return rows[0].id;
  });

/** Commande de l'API de jeu, envoyée au nom du compte connecté sur la page (le banquier n'a pas d'écran de ce prêt). */
export async function command<T = Record<string, unknown>>(
  page: Page,
  name: string,
  input: object,
): Promise<T> {
  const token = await page.evaluate(() => {
    const key = Object.keys(localStorage).find((each) => /^sb-.*-auth-token$/.test(each));
    return key
      ? (JSON.parse(localStorage.getItem(key) ?? '{}') as { access_token?: string }).access_token
      : undefined;
  });
  expect(token, 'jeton de la session').toBeTruthy();
  const reply = await page.request.post(`/api/commands/${name}`, {
    headers: { authorization: `Bearer ${token}`, [IDEMPOTENCY_HEADER]: randomUUID() },
    data: input,
  });
  const body = (await reply.json()) as { ok: boolean; data?: T };
  expect(body.ok, `${name} : ${JSON.stringify(body)}`).toBe(true);
  return body.data as T;
}

/**
 * Le voyage de la maison est échu (gardes levées le temps de l'écriture), puis le moteur le décharge et règle son prêt
 * maritime, dans l'ordre du tick (`voyageArrivals`, puis `bottomryArrivals`).
 */
export async function arrive(houseName: string) {
  await own(async (conn) => {
    await conn.transaction().execute(async (trx) => {
      await sql`alter table game.voyages disable trigger voyages_guard, disable trigger voyages_settled`.execute(
        trx,
      );
      await sql`update game.voyages set departed_at = now() - interval '5 hours', arrives_at = now() - interval '1 hour'
        where house_id = (select id from game.houses where name = ${houseName})`.execute(trx);
      await sql`alter table game.voyages enable trigger voyages_guard, enable trigger voyages_settled`.execute(
        trx,
      );
    });
    const { config } = await createConfigLoader(conn).at(new Date());
    await conn.transaction().execute(async (trx) => {
      const context = {
        trx,
        worldId: WORLD_ID,
        index: 0,
        scheduledAt: new Date(),
        config,
        rng: createRng('e2e'),
        dailyClose: false,
        seasonSwitch: false,
        catchUp: false,
      };
      await voyageArrivals.run(context);
      await bottomryArrivals.run(context);
    });
  });
}
