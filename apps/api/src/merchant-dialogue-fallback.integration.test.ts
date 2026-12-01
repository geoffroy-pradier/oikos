import { fakeProvider, memoryStore, type FakeReply } from '@oikos/ai';
import { ensureInitialConfig, INITIAL_CONFIG, type GameConfig } from '@oikos/config';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  answerOf,
  messageOf,
  offer,
  refused,
  run,
  scripted,
  withAi,
  written,
} from './merchant-dialogue.integration-fixtures';
import { db, owner, send } from './property.integration-fixtures';

// Repli du dialogue des marchands (#746), contre Supabase local : le joueur garde le formulaire de contre-offre.
beforeAll(() => ensureInitialConfig(db, INITIAL_CONFIG));
afterAll(() => Promise.all([db.destroy(), owner.destroy()]));

describe('repli du dialogue des marchands', () => {
  it('IA coupée, au plafond, en panne ou trop lente : refus AI_UNAVAILABLE, et le formulaire négocie', async () => {
    const cases: [string, GameConfig, FakeReply | null][] = [
      ['IA coupée', withAi(false), null],
      ['plafond nul', withAi(true, 0), null],
      ['panne', withAi(true), new Error('boom')],
      ['délai dépassé', withAi(true), 'hang'],
    ];
    for (const [label, config, reply] of cases) {
      const message = await written('Je t’en prends 3 amphores à 10 oboles pièce.');
      const provider = fakeProvider([reply ?? { text: '{}', inputTokens: 1, outputTokens: 1 }]);
      await run(provider, config);
      expect(await answerOf(message.player.houseId), label).toEqual(refused('AI_UNAVAILABLE'));
      // Coupée ou au plafond : aucun appel ne part.
      if (reply === null)
        expect(provider.requests.map(messageOf), label).not.toContain(message.text);
    }
    // Plafond atteint par la dépense du mois (un micro-euro dépensé, plus que le plafond de 1 moins la sortie réservée) : aucun appel ne part.
    const store = memoryStore();
    const [first, second] = [
      await written('Je t’en prends 3 amphores à 10 oboles pièce.'),
      await written('Je t’en prends 3 amphores à 10 oboles pièce.'),
    ];
    const tiny = withAi(true);
    tiny.ai = { ...tiny.ai, budgetMicroEurosPerActivePlayerMonth: 1, expectedActivePlayers: 1 };
    const merchant = { ...tiny.ai.usages.merchant, capShareBps: 10_000, maxOutputTokens: 1 };
    tiny.ai = { ...tiny.ai, usages: { ...tiny.ai.usages, merchant } };
    await store.record({
      usage: 'merchant',
      model: 'small',
      inputTokens: 0,
      outputTokens: 0,
      costMicroEuros: 1,
      outcome: 'ok',
      at: new Date(),
      durationMs: 1,
    });
    const provider = scripted({
      [first.text]: offer(10, 'obol', 3),
      [second.text]: offer(10, 'obol', 3),
    });
    await run(provider, tiny, store);
    expect(await answerOf(first.player.houseId)).toEqual(refused('AI_UNAVAILABLE'));
    expect(await answerOf(second.player.houseId)).toEqual(refused('AI_UNAVAILABLE'));
    expect(provider.requests.map(messageOf)).not.toContain(first.text);
    // Le formulaire reste la voie du jeu : la contre-offre du joueur, qui répond à ce que le marchand lit.
    const form = await send(first.player.user, 'merchant.counterOffer', {
      offerId: first.tin,
      quantity: 1,
      priceOboles: 200,
    });
    expect(form.body.data).toMatchObject({ outcome: 'accepted', trade: { quantity: 1 } });
  });
});
