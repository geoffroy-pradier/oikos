import { randomUUID } from 'node:crypto';
import { ensureInitialConfig, INITIAL_CONFIG, type GameConfig } from '@oikos/config';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { visit } from './merchant.integration-fixtures';
import { KALLISTE, newPlayer as newTrader } from './property.integration-fixtures';
import {
  appWithConfig,
  code,
  db,
  hire,
  newPlayer,
  owner,
  send,
} from './steward.integration-fixtures';

// Quotas d'IA d'un compte Mécène (8.4, 9, #752), contre Supabase local : le quota par maison et par jour de l'intendant
// et du marchand est relevé tant que le droit court, rendu dès qu'il finit, et le plafond mensuel ne change pas.
beforeAll(() => ensureInitialConfig(db, INITIAL_CONFIG));
afterAll(() => Promise.all([db.destroy(), owner.destroy()]));

/** Usages `steward` et `merchant` ouverts, `quota` par maison et par jour, relevé de `raiseBps` pour un Mécène. */
const aiOn = (quota: number, raiseBps: number, budget = 100_000) =>
  appWithConfig((config): GameConfig => ({
    ...config,
    shop: { offers: [], ...config.shop, patronAiQuotaBps: raiseBps },
    ai: {
      ...config.ai,
      budgetMicroEurosPerActivePlayerMonth: budget,
      expectedActivePlayers: budget === 1 ? 1 : 1_000_000,
      stewardDailyQuotaPerHouse: quota,
      merchantDailyQuotaPerHouse: quota,
      usages: {
        ...config.ai.usages,
        // Plafond d'un millionième d'euro : la sortie la plus chère d'un appel ne tient jamais dessous.
        steward: {
          ...config.ai.usages.steward,
          enabled: true,
          model: 'small',
          capShareBps: 10_000,
          ...(budget === 1 && { outputMicroEurosPerThousandTokens: 1_000 }),
        },
        merchant: {
          ...config.ai.usages.merchant,
          enabled: true,
          model: 'small',
          capShareBps: 10_000,
        },
      },
    },
  }));
const tripled = aiOn(1, 30_000);

/** Droit Mécène de 30 jours, accordé comme par un avis de paiement, dans une transaction. */
const makePatron = (user: string) =>
  owner.transaction().execute(async (trx) => {
    const { rows } = await sql<{ id: string }>`insert into game.shop_orders
      (user_id, offer_id, price_cents, grants, duration_days, provider)
      values (${user}, 'patron_month', 499, array['patron'], 30, 'fake') returning id`.execute(trx);
    await sql`update game.shop_orders set status = 'paid' where id = ${rows[0]?.id}`.execute(trx);
    await sql`insert into game.entitlements (user_id, entitlement, ends_at, order_id)
      values (${user}, 'patron', now() + interval '30 days', ${rows[0]?.id})`.execute(trx);
  });
/** Le droit a fini il y a une seconde : posé par le propriétaire, la garde du droit levée le temps de l'écrire. */
const endPatron = (user: string) =>
  owner.transaction().execute(async (trx) => {
    await sql`alter table game.entitlements disable trigger entitlements_guard`.execute(trx);
    await sql`update game.entitlements set starts_at = now() - interval '30 days', ends_at = now() - interval '1 second'
      where user_id = ${user}`.execute(trx);
    await sql`alter table game.entitlements enable trigger entitlements_guard`.execute(trx);
  });

const instruct = (user: string, stewardId: string, via = tripled) =>
  send(user, 'steward.submitInstruction', { stewardId, text: 'garde 20 sacs' }, randomUUID(), via);
/** Répond à la consigne en attente, comme le moteur, pour libérer l'intendant. */
const answer = (stewardId: string) =>
  owner.transaction().execute(async (trx) => {
    await sql`insert into game.steward_proposals (instruction_id, refusal)
      select id, 'AMBIGUOUS' from game.steward_instructions where steward_id = ${stewardId} and status = 'pending'`.execute(
      trx,
    );
    await sql`update game.steward_instructions set status = 'answered'
      where steward_id = ${stewardId} and status = 'pending'`.execute(trx);
  });
/** Consignes acceptées à la suite, chacune répondue, jusqu'au premier refus. */
async function instructions(user: string, stewardId: string, via = tripled) {
  const codes: string[] = [];
  for (let i = 0; i < 5; i += 1) {
    codes.push(code(await instruct(user, stewardId, via)));
    if (codes.at(-1) !== 'ok') return codes;
    await answer(stewardId);
  }
  return codes;
}

describe('quotas d’IA d’un compte Mécène (#752)', () => {
  it('intendant : quota triplé pour le Mécène, ordinaire pour les autres, rendu dès que le droit finit', async () => {
    const [patron, plain, lapsed] = [await newPlayer(), await newPlayer(), await newPlayer()];
    await makePatron(patron.user);
    await makePatron(lapsed.user);
    await endPatron(lapsed.user);
    expect(await instructions(patron.user, await hire(patron.user, patron.mill))).toEqual([
      'ok',
      'ok',
      'ok',
      'AI_UNAVAILABLE',
    ]);
    for (const player of [plain, lapsed])
      expect(await instructions(player.user, await hire(player.user, player.mill))).toEqual([
        'ok',
        'AI_UNAVAILABLE',
      ]);
    // Le droit du Mécène finit : son quota du jour redevient l'ordinaire, déjà dépassé.
    await endPatron(patron.user);
    expect(code(await instruct(patron.user, await hire(patron.user, patron.field)))).toBe(
      'AI_UNAVAILABLE',
    );
  });

  it('intendant : le plafond mensuel de l’usage ne change pas pour un Mécène', async () => {
    const patron = await newPlayer();
    await makePatron(patron.user);
    const stewardId = await hire(patron.user, patron.mill);
    expect(code(await instruct(patron.user, stewardId, aiOn(1, 30_000, 1)))).toBe('AI_UNAVAILABLE');
    expect(code(await instruct(patron.user, stewardId))).toBe('ok');
  });

  it('marchand : quota doublé pour le Mécène, ordinaire pour un autre', async () => {
    const doubled = aiOn(1, 20_000);
    const [, tin] = await visit(-1, 24);
    const write = (user: string) =>
      send(
        user,
        'merchant.submitDialogue',
        { offerId: tin, text: 'Ton prix ?' },
        randomUUID(),
        doubled,
      );
    const answered = (houseId: string) =>
      owner.transaction().execute(async (trx) => {
        await sql`update game.merchant_dialogues set status = 'answered', text = null, refusal = 'AMBIGUOUS'
          where house_id = ${houseId} and status = 'pending'`.execute(trx);
      });
    const [patron, plain] = [await newTrader(KALLISTE), await newTrader(KALLISTE)];
    await makePatron(patron.user);
    const codes = async (player: typeof patron) => {
      const seen: string[] = [];
      for (let i = 0; i < 3 && seen.at(-1) !== 'AI_UNAVAILABLE'; i += 1) {
        seen.push(code(await write(player.user)));
        await answered(player.houseId);
      }
      return seen;
    };
    expect(await codes(patron)).toEqual(['ok', 'ok', 'AI_UNAVAILABLE']);
    expect(await codes(plain)).toEqual(['ok', 'AI_UNAVAILABLE']);
  });
});
