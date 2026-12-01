import { randomUUID } from 'node:crypto';
import { ensureInitialConfig, INITIAL_CONFIG, type GameConfig } from '@oikos/config';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { visit } from './merchant.integration-fixtures';
import { db, eventsOf, KALLISTE, newPlayer, owner, send } from './property.integration-fixtures';
import { appWithConfig, type App } from './voyage.integration-fixtures';

// Dialogue avec les marchands PNJ (#746), contre Supabase local. Chaque test a sa maison et son escale, posée par le
// propriétaire hors des gardes de planification, comme pour les contre-offres (#745).
beforeAll(() => ensureInitialConfig(db, INITIAL_CONFIG));
afterAll(() => Promise.all([db.destroy(), owner.destroy()]));
const codeOf = (reply: { body: { error?: { code: string } } }) => reply.body.error?.code ?? 'ok';

/** Usage `merchant` ouvert, plafond large (ou nul), `quota` messages par maison et par jour de jeu. */
const aiOn = (quota: number, budget = 100_000) =>
  appWithConfig((config): GameConfig => ({
    ...config,
    ai: {
      ...config.ai,
      budgetMicroEurosPerActivePlayerMonth: budget,
      expectedActivePlayers: 1_000_000,
      merchantDailyQuotaPerHouse: quota,
      usages: {
        ...config.ai.usages,
        merchant: {
          ...config.ai.usages.merchant,
          enabled: true,
          model: 'small',
          capShareBps: 10_000,
        },
      },
    },
  }));
const [open, single] = [aiOn(10), aiOn(1)];
// Plafond d'un millionième d'euro : la sortie la plus chère d'un appel ne tient jamais dessous.
const capped = appWithConfig((config) => ({
  ...config,
  ai: {
    ...config.ai,
    budgetMicroEurosPerActivePlayerMonth: 1,
    expectedActivePlayers: 1,
    merchantDailyQuotaPerHouse: 10,
    usages: {
      ...config.ai.usages,
      merchant: {
        ...config.ai.usages.merchant,
        enabled: true,
        capShareBps: 10_000,
        outputMicroEurosPerThousandTokens: 1_000,
      },
    },
  },
}));

const TEXT = 'Je t’en prends 3 amphores à 10 oboles pièce.';
const submit = (user: string, offerId: string, via: App, text = TEXT, key?: string) =>
  send(user, 'merchant.submitDialogue', { offerId, text }, key, via);
const dialoguesOf = async (houseId: string) =>
  (
    await sql<{ id: string; offer_id: string; text: string | null; status: string }>`
      select id, offer_id, text, status from game.merchant_dialogues
      where house_id = ${houseId} order by created_at, id`.execute(db)
  ).rows;
/** Répond au dialogue en attente, comme le moteur, pour libérer la maison. */
const answer = (houseId: string) =>
  owner.transaction().execute(async (trx) => {
    await sql`update game.merchant_dialogues set status = 'answered', text = null, refusal = 'AMBIGUOUS'
      where house_id = ${houseId} and status = 'pending'`.execute(trx);
  });

describe('merchant.submitDialogue', () => {
  it('IA coupée, refuse sans rien écrire : le formulaire de contre-offre reste la voie du jeu', async () => {
    const player = await newPlayer(KALLISTE);
    const model = `m${randomUUID().replace(/-/g, '').slice(0, 20)}`;
    const [, tin] = await visit(-1, 24, model);
    // La configuration de test garde tous les usages coupés, comme la configuration initiale.
    expect(codeOf(await submit(player.user, tin, appWithConfig()))).toBe('AI_UNAVAILABLE');
    expect(codeOf(await submit(player.user, tin, capped))).toBe('AI_UNAVAILABLE');
    expect(codeOf(await submit(player.user, tin, aiOn(0)))).toBe('AI_UNAVAILABLE');
    const off = appWithConfig((config) => ({
      ...config,
      ai: {
        ...config.ai,
        budgetMicroEurosPerActivePlayerMonth: 100_000,
        expectedActivePlayers: 1_000_000,
        merchantDailyQuotaPerHouse: 10,
        usages: {
          ...config.ai.usages,
          merchant: { ...config.ai.usages.merchant, enabled: false, capShareBps: 10_000 },
        },
      },
    }));
    expect(codeOf(await submit(player.user, tin, off))).toBe('AI_UNAVAILABLE');
    expect(await dialoguesOf(player.houseId)).toEqual([]);
    // Le marchand de l'escale, aux règles du phénicien de la configuration initiale, négocie par le formulaire.
    const form = await send(
      player.user,
      'merchant.counterOffer',
      { offerId: tin, quantity: 1, priceOboles: 200 },
      undefined,
      appWithConfig((config) => {
        const phoenician = config.merchants?.models['phoenician'];
        if (!config.merchants || !phoenician) throw new Error('phoenician expected');
        return {
          ...config,
          merchants: {
            ...config.merchants,
            models: { ...config.merchants.models, [model]: phoenician },
          },
        };
      }),
    );
    expect(form.body.data).toMatchObject({ outcome: 'accepted', trade: { quantity: 1 } });
  });

  it('met le message en file, un seul en attente par offre ; rejoué, rien de plus ; le texte reste hors du journal', async () => {
    const player = await newPlayer(KALLISTE);
    const [oil, tin] = await visit();
    const key = randomUUID();
    const first = await submit(player.user, tin, open, `  ${TEXT}\n`, key);
    expect(first.status).toBe(200);
    expect(first.body.data).toMatchObject({ offerId: tin, dialogueId: expect.any(String) });
    expect(await submit(player.user, tin, open, `  ${TEXT}\n`, key)).toEqual(first);
    expect(await dialoguesOf(player.houseId)).toEqual([
      { id: first.body.data.dialogueId, offer_id: tin, text: TEXT, status: 'pending' },
    ]);
    expect(codeOf(await submit(player.user, tin, open, 'autre chose'))).toBe('DIALOGUE_PENDING');
    expect(codeOf(await submit(player.user, oil, open))).toBe('ok');
    const logged = await sql<{ input: Record<string, unknown> }>`select input from game.command_log
      where user_id = ${player.user} and command = 'merchant.submitDialogue'`.execute(db);
    expect(logged.rows).toEqual(
      [1, 2, 3].map(() => ({ input: expect.objectContaining({ redacted: true }) })),
    );
    const leaked = await sql`select 1 from game.command_log c where c.user_id = ${player.user}
      and (c.input::text || c.response::text) like ${'%amphores%'}`.execute(db);
    expect(leaked.rows).toEqual([]);
    expect(await eventsOf(player.houseId, 'MerchantDialogueSubmitted')).toEqual([
      { houseId: player.houseId, offerId: tin, dialogueId: first.body.data.dialogueId },
      { houseId: player.houseId, offerId: oil, dialogueId: expect.any(String) },
    ]);
    // Répondu, le message en laisse passer un autre sur la même offre.
    await answer(player.houseId);
    expect(codeOf(await submit(player.user, tin, open, 'et si 4 à 9 oboles ?'))).toBe('ok');
  });

  it('quota par maison et par jour de jeu : épuisé, refus ; l’autre maison garde le sien', async () => {
    const [alice, bob] = [await newPlayer(KALLISTE), await newPlayer(KALLISTE)];
    const [oil, tin] = await visit();
    expect(codeOf(await submit(alice.user, tin, single))).toBe('ok');
    await answer(alice.houseId);
    expect(codeOf(await submit(alice.user, oil, single))).toBe('AI_UNAVAILABLE');
    expect(codeOf(await submit(bob.user, oil, single))).toBe('ok');
    // Au jour de jeu suivant le compte repart de zéro : les messages d'hier (rendus vieux par le propriétaire) ne comptent plus.
    await owner.transaction().execute(async (trx) => {
      await sql`set local session_replication_role = replica`.execute(trx);
      await sql`update game.merchant_dialogues set created_at = now() - interval '2 days'
        where house_id = ${alice.houseId}`.execute(trx);
    });
    expect(codeOf(await submit(alice.user, oil, single))).toBe('ok');
    expect(codeOf(await submit(alice.user, tin, single))).toBe('AI_UNAVAILABLE');
  });

  it('refuse une offre inconnue, une escale finie ou à venir, et un texte vide ou trop long', async () => {
    const player = await newPlayer(KALLISTE);
    const [ended] = await visit(-48, -24);
    const [coming] = await visit(24, 48);
    expect(codeOf(await submit(player.user, randomUUID(), open))).toBe('OFFER_NOT_FOUND');
    expect(codeOf(await submit(player.user, ended, open))).toBe('MERCHANT_NOT_IN_PORT');
    expect(codeOf(await submit(player.user, coming, open))).toBe('MERCHANT_NOT_IN_PORT');
    expect(codeOf(await submit(player.user, ended, open, '   '))).toBe('VALIDATION_FAILED');
    expect(codeOf(await submit(player.user, ended, open, 'a'.repeat(501)))).toBe(
      'VALIDATION_FAILED',
    );
    // Ce que la base refuserait (NUL, texte sans caractère visible) est refusé avant elle, jamais en erreur interne.
    for (const text of ['\u001c\u001d\u001e\u001f\u0085', 'trois\u0000amphores', '\u0085 \u001f'])
      expect(codeOf(await submit(player.user, ended, open, text)), text).toBe('VALIDATION_FAILED');
    expect(await dialoguesOf(player.houseId)).toEqual([]);
  });
});
