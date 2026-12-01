import { randomUUID } from 'node:crypto';
import { fakeProvider, memoryStore, type ProviderRequest } from '@oikos/ai';
import type { GameConfig } from '@oikos/config';
import { answerMerchantDialogues } from '@oikos/engine';
import { sql } from 'kysely';
import { visit } from './merchant.integration-fixtures';
import { db, KALLISTE, newPlayer, owner } from './property.integration-fixtures';
import { TEST_CONFIG } from './test-config';
import { WORLD } from './voyage.integration-fixtures';

// Réponse du moteur aux messages des marchands (#746) : D'autres fichiers laissent des messages en attente dans le même
// monde ; le fournisseur factice répond selon le texte de chaque message, et chaque test ne regarde que les siens.
export const withAi = (enabled: boolean, cap = 10_000): GameConfig => ({
  ...TEST_CONFIG.config,
  ai: {
    ...TEST_CONFIG.config.ai,
    budgetMicroEurosPerActivePlayerMonth: 100_000,
    expectedActivePlayers: 1_000_000,
    merchantDailyQuotaPerHouse: 50,
    usages: {
      ...TEST_CONFIG.config.ai.usages,
      merchant: {
        ...TEST_CONFIG.config.ai.usages.merchant,
        enabled,
        model: 'small',
        timeoutMs: 200,
        capShareBps: cap,
        outputMicroEurosPerThousandTokens: 10,
      },
    },
  },
});
export const loader = (config = withAi(true)) => ({
  at: () => Promise.resolve({ ...TEST_CONFIG, config }),
});

/** Ce que le modèle a reçu : le message du joueur, lu dans les données de la requête. */
export const messageOf = (request: ProviderRequest) =>
  (JSON.parse(request.data.replace(/^<donnees>|<\/donnees>$/g, '')) as { message?: string })
    .message;
/** Fournisseur factice : la réponse de chaque message connu, un refus « pas d'offre » pour les autres. */
export const scripted = (answers: Record<string, unknown>) =>
  fakeProvider([
    (request) => ({
      text: JSON.stringify(answers[messageOf(request) ?? ''] ?? { refusal: 'noOffer' }),
      inputTokens: 40,
      outputTokens: 30,
    }),
  ]);
export const run = (
  provider: ReturnType<typeof fakeProvider>,
  config = withAi(true),
  store = memoryStore(),
) =>
  answerMerchantDialogues(db, WORLD, { now: new Date(), config: loader(config), provider, store });

/** Un message en attente d'une maison à l'offre d'étain d'une escale en cours, que le propriétaire inscrit. */
export async function written(body: string, hours: [number, number] = [-1, 24]) {
  const player = await newPlayer(KALLISTE);
  const model = `m${randomUUID().replace(/-/g, '').slice(0, 20)}`;
  const [, tin] = await visit(hours[0], hours[1], model);
  // Un suffixe sans chiffre ni mot de monnaie rend le texte propre à ce test, sans le rendre ambigu.
  const suffix = randomUUID().replace(/\d|-/g, 'k').slice(0, 8);
  const text = `${body} (${suffix})`;
  await owner.transaction().execute(async (trx) => {
    await sql`insert into game.merchant_dialogues (world_id, house_id, offer_id, text)
      values (${WORLD}, ${player.houseId}, ${tin}, ${text})`.execute(trx);
  });
  return { player, tin, text, model };
}
export const answerOf = async (houseId: string) =>
  (
    await sql<{
      status: string;
      text: string | null;
      reply: string | null;
      price_oboles: string | null;
      quantity: string | null;
      refusal: string | null;
    }>`select status, text, reply, price_oboles, quantity, refusal from game.merchant_dialogues
      where house_id = ${houseId}`.execute(owner)
  ).rows[0];
export const REPLY = 'Voilà un client qui sait marchander.';
export const offer = (amount: number, unit: string, quantity: number) => ({
  reply: REPLY,
  offer: { price: { amount, unit }, quantity },
});
export const refused = (refusal: string) => ({
  status: 'answered',
  text: null,
  reply: null,
  price_oboles: null,
  quantity: null,
  refusal,
});
