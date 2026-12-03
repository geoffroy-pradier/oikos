import { randomUUID } from 'node:crypto';
import { ensureInitialConfig, INITIAL_CONFIG, type GameConfig } from '@oikos/config';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  balanceOf,
  db,
  eventsOf,
  give,
  GRANT,
  KALLISTE,
  newPlayer,
  owner,
  send,
} from './property.integration-fixtures';
import { appWithConfig, WORLD, type App } from './voyage.integration-fixtures';

// Contre-offres aux marchands PNJ (#745), contre Supabase local. Chaque test a son marchand, sous un nom tiré au hasard,
// aux règles du marchand phénicien de la configuration initiale (huile achetée de 9 000 à 11 500 pb de la référence,
// étain vendu de 10 000 à 13 000 pb), avec l'huile et l'étain à 100 oboles de référence : à Timè nulle, sans abandon,
// le marchand concède 3 % ; il en concède 10 % au plus. Ses escales sont posées par le propriétaire, hors des gardes de
// planification ; la base date les tours à l'horloge de sa configuration en vigueur, la configuration initiale.
beforeAll(() => ensureInitialConfig(db, INITIAL_CONFIG));
afterAll(() => Promise.all([db.destroy(), owner.destroy()]));
const FAUCET = 'faucet_merchant_purchases';
const SINK = 'sink_merchant_sales';
const codeOf = (reply: { body: { error?: { code: string } } }) => reply.body.error?.code;
const reference = (config: GameConfig, prices: Record<string, number>): GameConfig => ({
  ...config,
  goods: config.goods.map((good) => ({
    ...good,
    referencePriceOboles: prices[good.id] ?? good.referencePriceOboles,
  })),
});

/** Un marchand neuf aux règles phéniciennes, et l'API qui le connaît, aux références données. */
function merchant(prices: Record<string, number> = { olive_oil: 100, tin: 100 }) {
  const model = `m${randomUUID().replace(/-/g, '').slice(0, 20)}`;
  const via = appWithConfig((config) => {
    const merchants = config.merchants;
    const phoenician = merchants?.models['phoenician'];
    if (!merchants || !phoenician) throw new Error('phoenician expected in the initial config');
    return {
      ...reference(config, prices),
      merchants: { ...merchants, models: { ...merchants.models, [model]: phoenician } },
    };
  });
  return { model, via };
}

/** Une escale de `model` de `from` à `to` (en heures depuis maintenant) ; rend ses offres : huile achetée, étain vendu. */
async function visit(model: string, oil: number, tin: number, from = -1, to = 24, startDay = 1) {
  return owner.transaction().execute(async (trx) => {
    await sql`set local session_replication_role = replica`.execute(trx);
    const { rows } = await sql<{ id: string }>`insert into game.merchant_visits (world_id, model,
        city_id, planned_day, start_day, end_day, starts_at, ends_at, seed)
      values (${WORLD}, ${model}, ${KALLISTE}, 0, ${startDay}, ${startDay + 1},
        now() + make_interval(hours => ${from}), now() + make_interval(hours => ${to}), repeat('ab', 32))
      returning id`.execute(trx);
    const offers = await sql<{ id: string }>`insert into game.merchant_offers (world_id, visit_id,
        good_id, side, quantity, price_oboles)
      values (${WORLD}, ${rows[0]?.id}, 'olive_oil', 'buy', 50, ${oil}),
        (${WORLD}, ${rows[0]?.id}, 'tin', 'sell', 50, ${tin}) returning id`.execute(trx);
    return offers.rows.map((row) => row.id) as [string, string];
  });
}
const counter = (
  via: App,
  user: string,
  offerId: string,
  quantity: number,
  priceOboles: number,
  key?: string,
) => send(user, 'merchant.counterOffer', { offerId, quantity, priceOboles }, key, via);
const stockOf = async (houseId: string, goodId: string) =>
  Number(
    (
      await sql<{ quantity: string }>`select quantity from game.inventories
        where house_id = ${houseId} and city_id = ${KALLISTE} and good_id = ${goodId}`.execute(db)
    ).rows[0]?.quantity ?? 0,
  );
const memoryOf = async (houseId: string, model: string) =>
  (
    await sql<{ fact: string }>`select fact from game.merchant_memories
      where house_id = ${houseId} and model = ${model} order by fact`.execute(db)
  ).rows.map((row) => row.fact);
/** Timè de la maison, posée par le propriétaire comme si son journal l'avait portée là. */
const honor = (houseId: string, value: number) =>
  owner.transaction().execute(async (trx) => {
    await sql`set local session_replication_role = replica`.execute(trx);
    await sql`insert into game.honor (house_id, world_id, honor) values (${houseId}, ${WORLD}, ${value})
      on conflict (house_id) do update set honor = excluded.honor`.execute(trx);
  });
/** Tours du jour d'une offre tels que le joueur les lit (`my_merchant_rounds`, #1233), sous ses règles par ligne. */
const roundsSeen = (user: string, offerId: string) =>
  owner.transaction().execute(async (trx) => {
    await sql`set local role authenticated`.execute(trx);
    const claims = JSON.stringify({ sub: user, role: 'authenticated' });
    await sql`select set_config('request.jwt.claims', ${claims}, true)`.execute(trx);
    const { rows } = await sql<{ house_id: string; rounds: number }>`
      select house_id, rounds from public.my_merchant_rounds where offer_id = ${offerId}`.execute(
      trx,
    );
    return rows;
  });

describe('merchant.counterOffer', () => {
  it('accord au premier tour, dans les deux sens : le marché se conclut au prix proposé ; rejouable', async () => {
    const { model, via } = merchant();
    const player = await newPlayer(KALLISTE);
    await give(player.houseId, 'olive_oil', 40);
    const [oil, tin] = await visit(model, 100, 120);
    const [faucet, sink] = [await balanceOf(FAUCET), await balanceOf(SINK)];
    const key = randomUUID();
    const sold = await counter(via, player.user, oil, 10, 103, key);
    expect(sold).toMatchObject({
      status: 200,
      body: {
        data: {
          offerId: oil,
          round: 1,
          roundsLeft: 2,
          outcome: 'accepted',
          priceOboles: 103,
          nextPriceOboles: null,
          trade: { side: 'buy', quantity: 10, priceOboles: 103, oboles: 1030, remaining: 40 },
        },
      },
    });
    expect(await counter(via, player.user, oil, 10, 103, key)).toEqual(sold);
    // 3 % de 120, arrondis contre la monnaie : 116,4 vaut 117.
    const bought = await counter(via, player.user, tin, 2, 117);
    expect(bought.body.data).toMatchObject({
      outcome: 'accepted',
      trade: { oboles: 234, remaining: 48 },
    });
    expect([
      await balanceOf(player.houseId),
      await balanceOf(FAUCET),
      await balanceOf(SINK),
      await stockOf(player.houseId, 'olive_oil'),
      await stockOf(player.houseId, 'tin'),
    ]).toEqual([GRANT + 1030 - 234, faucet - 1030, sink + 234, 30, 2]);
    expect(await eventsOf(player.houseId, 'MerchantTrade')).toMatchObject([
      { offerId: oil, priceOboles: 103, oboles: 1030 },
      { offerId: tin, priceOboles: 117, oboles: 234 },
    ]);
    expect(await eventsOf(player.houseId, 'MerchantCounterOffer')).toMatchObject([
      { offerId: oil, round: 1, outcome: 'accepted' },
      { offerId: tin, round: 1, outcome: 'accepted' },
    ]);
    expect(await memoryOf(player.houseId, model)).toEqual(['deal', 'deal']);
  });

  it('accord après concession : le marchand avance son prix tour après tour, la maison le prend au dernier', async () => {
    const { model, via } = merchant();
    const player = await newPlayer(KALLISTE);
    await give(player.houseId, 'olive_oil', 10);
    const [oil, tin] = await visit(model, 100, 120);
    const answer = async (offerId: string, quantity: number, price: number) =>
      (await counter(via, player.user, offerId, quantity, price)).body.data;
    expect(await answer(oil, 5, 110)).toMatchObject({
      round: 1,
      outcome: 'refused',
      nextPriceOboles: 101,
      roundsLeft: 2,
      trade: null,
    });
    expect(await answer(oil, 5, 105)).toMatchObject({ round: 2, nextPriceOboles: 102 });
    expect(await answer(oil, 5, 102)).toMatchObject({
      round: 3,
      outcome: 'accepted',
      roundsLeft: 0,
      trade: { oboles: 510 },
    });
    expect(await answer(tin, 1, 100)).toMatchObject({ outcome: 'refused', nextPriceOboles: 119 });
    expect(await answer(tin, 1, 110)).toMatchObject({ outcome: 'refused', nextPriceOboles: 118 });
    expect(await balanceOf(player.houseId)).toBe(GRANT + 510);
    expect(await stockOf(player.houseId, 'olive_oil')).toBe(5);
    expect(await eventsOf(player.houseId, 'MerchantTrade')).toHaveLength(1);
  });

  it('fermeture : au-delà des tours du jour, NEGOTIATION_CLOSED, même dans la réserve ; une autre maison négocie', async () => {
    const { model, via } = merchant();
    const [player, other] = [await newPlayer(KALLISTE), await newPlayer(KALLISTE)];
    await give(player.houseId, 'olive_oil', 10);
    await give(other.houseId, 'olive_oil', 10);
    const [oil] = await visit(model, 100, 120);
    for (const round of [1, 2])
      expect((await counter(via, player.user, oil, 1, 150)).body.data).toMatchObject({
        round,
        outcome: 'refused',
      });
    expect((await counter(via, player.user, oil, 1, 150)).body.data).toMatchObject({
      round: 3,
      outcome: 'refused',
      nextPriceOboles: null,
      roundsLeft: 0,
    });
    expect(codeOf(await counter(via, player.user, oil, 1, 150))).toBe('NEGOTIATION_CLOSED');
    expect(codeOf(await counter(via, player.user, oil, 1, 100))).toBe('NEGOTIATION_CLOSED');
    expect(await balanceOf(player.houseId)).toBe(GRANT);
    // La lecture du joueur (#1233) compte les tours au même jour de jeu que la commande, refus de fermeture exclus.
    expect(await roundsSeen(player.user, oil)).toEqual([{ house_id: player.houseId, rounds: 3 }]);
    expect(await roundsSeen(other.user, oil)).toEqual([]);
    expect((await counter(via, other.user, oil, 1, 103)).body.data).toMatchObject({
      round: 1,
      outcome: 'accepted',
    });
    // Chaque maison lit les siens, jamais ceux de l'autre.
    expect(await roundsSeen(other.user, oil)).toEqual([{ house_id: other.houseId, rounds: 1 }]);
    expect(await roundsSeen(player.user, oil)).toEqual([{ house_id: player.houseId, rounds: 3 }]);
    // Une version sans négociation : pas de contre-offre.
    const closed = appWithConfig((config) => {
      const merchants = config.merchants;
      if (!merchants) throw new Error('merchants expected');
      const rest = { ...merchants };
      delete rest.negotiation;
      return { ...config, merchants: rest };
    });
    expect(codeOf(await counter(closed, other.user, oil, 1, 100))).toBe('NEGOTIATION_CLOSED');
  });

  it('refus sans effet ni tour consommé : hors escale, offre inconnue, au-delà du reste, sans stock ou sans fonds au prix proposé', async () => {
    const { model, via } = merchant();
    const player = await newPlayer(KALLISTE);
    await give(player.houseId, 'olive_oil', 3);
    const [oil, tin] = await visit(model, 100, 120);
    const [gone] = await visit(model, 100, 120, -48, -1, 2);
    const [later] = await visit(model, 100, 120, 1, 48, 3);
    for (const [offerId, quantity, price, code] of [
      [gone, 1, 103, 'MERCHANT_NOT_IN_PORT'],
      [later, 1, 103, 'MERCHANT_NOT_IN_PORT'],
      [randomUUID(), 1, 103, 'OFFER_NOT_FOUND'],
      [oil, 51, 103, 'OFFER_EXHAUSTED'],
      // Dans la réserve, mais sans le stock : refusé avant la réponse, qui ne dit rien de la réserve.
      [oil, 4, 103, 'INSUFFICIENT_STOCK'],
      [oil, 4, 999, 'INSUFFICIENT_STOCK'],
      [tin, Math.floor(GRANT / 117) + 1, 117, 'INSUFFICIENT_FUNDS'],
      [tin, Math.floor(GRANT / 100) + 1, 100, 'INSUFFICIENT_FUNDS'],
    ] as const)
      expect([code, codeOf(await counter(via, player.user, offerId, quantity, price))]).toEqual([
        code,
        code,
      ]);
    expect(
      codeOf(await send(player.user, 'merchant.counterOffer', { offerId: oil, quantity: 1 })),
    ).toBe('VALIDATION_FAILED');
    expect(await eventsOf(player.houseId, 'MerchantCounterOffer')).toEqual([]);
    // Aucun tour consommé : le premier est encore à jouer.
    expect((await counter(via, player.user, oil, 3, 103)).body.data).toMatchObject({
      round: 1,
      outcome: 'accepted',
    });
  });

  it('mémoire : un abandon passé durcit les conditions, la Timè les adoucit', async () => {
    const { model, via } = merchant();
    const [quitter, fresh, honored] = [
      await newPlayer(KALLISTE),
      await newPlayer(KALLISTE),
      await newPlayer(KALLISTE),
    ];
    for (const player of [quitter, fresh, honored]) await give(player.houseId, 'olive_oil', 10);
    // Une escale finie du même marchand, où la maison a conclu un marché symbolique d'une unité au premier tour, puis
    // marchandé sans conclure (posée comme par la commande) : le marché n'efface pas le refus qui le suit.
    const [past] = await visit(model, 100, 120, -48, -1, 4);
    await owner.transaction().execute(async (trx) => {
      await sql`set local session_replication_role = replica`.execute(trx);
      await sql`insert into game.merchant_counter_offers (world_id, house_id, offer_id, game_day, round, quantity,
          price_oboles, reserve_oboles, outcome, reply_oboles, ledger_entry_id)
        values (${WORLD}, ${quitter.houseId}, ${past}, 1, 1, 1, 100, 103, 'accepted', null, ${randomUUID()}),
          (${WORLD}, ${quitter.houseId}, ${past}, 1, 2, 1, 150, 103, 'refused', 101, null)`.execute(
        trx,
      );
    });
    const [oil] = await visit(model, 100, 120, -1, 24, 5);
    // 2 % de concession après un abandon : 103 est refusé, 102 accepté ; le marchand s'en souvient dans la transaction.
    expect((await counter(via, quitter.user, oil, 1, 103)).body.data).toMatchObject({
      outcome: 'refused',
      nextPriceOboles: 100,
    });
    expect(await memoryOf(quitter.houseId, model)).toEqual(['abandoned']);
    expect((await counter(via, quitter.user, oil, 1, 102)).body.data).toMatchObject({
      outcome: 'accepted',
    });
    expect(await memoryOf(quitter.houseId, model)).toEqual(['abandoned', 'deal']);
    // Une maison que le marchand ne connaît pas : 103.
    expect((await counter(via, fresh.user, oil, 1, 103)).body.data.outcome).toBe('accepted');
    // Timè au plus haut : 10 % de concession, le plafond.
    await honor(honored.houseId, 10_000);
    expect((await counter(via, honored.user, oil, 1, 111)).body.data.outcome).toBe('refused');
    expect((await counter(via, honored.user, oil, 1, 110)).body.data.outcome).toBe('accepted');
    // Un autre marchand ne se souvient de rien.
    const elsewhere = merchant();
    const [other] = await visit(elsewhere.model, 100, 120, -1, 24, 5);
    expect((await counter(elsewhere.via, quitter.user, other, 1, 103)).body.data.outcome).toBe(
      'accepted',
    );
  });

  it('mémoire : les tours s’ordonnent par jour puis par tour ; une négociation finie sur un marché n’est pas un abandon', async () => {
    const { model, via } = merchant();
    const [late, settled] = [await newPlayer(KALLISTE), await newPlayer(KALLISTE)];
    for (const player of [late, settled]) await give(player.houseId, 'olive_oil', 10);
    // Escale finie, posée comme par la commande : (a) un marché au tour 3 du jour 1, puis un refus au jour 2, est un
    // abandon (2 % : 103 refusé) ; (b) un refus puis un marché ne l'est pas (3 % : 103 accepté, sans passé).
    const [past] = await visit(model, 100, 120, -48, -1, 8);
    await owner.transaction().execute(async (trx) => {
      await sql`set local session_replication_role = replica`.execute(trx);
      await sql`insert into game.merchant_counter_offers (world_id, house_id, offer_id, game_day, round, quantity,
          price_oboles, reserve_oboles, outcome, reply_oboles, ledger_entry_id)
        values (${WORLD}, ${late.houseId}, ${past}, 1, 3, 1, 100, 103, 'accepted', null, ${randomUUID()}),
          (${WORLD}, ${late.houseId}, ${past}, 2, 1, 1, 150, 103, 'refused', 101, null),
          (${WORLD}, ${settled.houseId}, ${past}, 1, 1, 1, 150, 103, 'refused', 101, null),
          (${WORLD}, ${settled.houseId}, ${past}, 1, 2, 1, 101, 103, 'accepted', null, ${randomUUID()})`.execute(
        trx,
      );
    });
    const [oil] = await visit(model, 100, 120, -1, 24, 9);
    expect((await counter(via, late.user, oil, 1, 103)).body.data.outcome).toBe('refused');
    expect(await memoryOf(late.houseId, model)).toEqual(['abandoned']);
    expect((await counter(via, settled.user, oil, 1, 103)).body.data.outcome).toBe('accepted');
    expect(await memoryOf(settled.houseId, model)).toEqual(['deal']);
  });

  it('jamais au-delà des bornes de la configuration (#1151), ni après un changement de référence', async () => {
    const { model, via } = merchant();
    const player = await newPlayer(KALLISTE);
    await give(player.houseId, 'olive_oil', 10);
    await honor(player.houseId, 10_000);
    // Achat affiché à 112 : 10 % porteraient la réserve à 123, l'écart le plus haut (11 500 pb) la tient à 115.
    // Vente affichée à 105 : 10 % la porteraient à 95, l'écart le plus bas (10 000 pb) la tient à 100.
    const [oil, tin] = await visit(model, 112, 105);
    const take = async (app: App, offerId: string, price: number) =>
      (await counter(app, player.user, offerId, 1, price)).body.data.outcome;
    expect(await take(via, oil, 116)).toBe('refused');
    expect(await take(via, oil, 115)).toBe('accepted');
    expect(await take(via, tin, 99)).toBe('refused');
    expect(await take(via, tin, 100)).toBe('accepted');
    // Référence de l'huile baissée à 90 depuis la planification : la borne (103) passe sous le prix affiché, le marchand
    // ne concède plus rien.
    const lowered = merchant({ olive_oil: 90, tin: 100 });
    const [cheap] = await visit(lowered.model, 112, 105, -1, 24, 6);
    expect(await take(lowered.via, cheap, 113)).toBe('refused');
    expect(await take(lowered.via, cheap, 112)).toBe('accepted');
    // Un marchand que la configuration ne décrit plus ne concède rien non plus.
    const [unknown] = await visit(`m${randomUUID().replace(/-/g, '').slice(0, 20)}`, 100, 120);
    expect(await take(via, unknown, 101)).toBe('refused');
    expect(await take(via, unknown, 100)).toBe('accepted');
  });

  it('sous concurrence, une maison ne joue pas plus de tours que permis, et l’offre ne sert pas plus que sa quantité', async () => {
    const { model, via } = merchant();
    const player = await newPlayer(KALLISTE);
    await give(player.houseId, 'olive_oil', 10);
    const [oil] = await visit(model, 100, 120);
    const replies = await Promise.all(
      Array.from({ length: 6 }, () => counter(via, player.user, oil, 1, 150)),
    );
    const codes = replies.map((reply) => (reply.status === 200 ? 'ok' : codeOf(reply))).sort();
    expect(codes).toEqual([...Array<string>(3).fill('NEGOTIATION_CLOSED'), 'ok', 'ok', 'ok']);
    const rounds = await sql<{ round: number }>`select round from game.merchant_counter_offers
      where house_id = ${player.houseId} order by round`.execute(db);
    expect(rounds.rows.map((row) => row.round)).toEqual([1, 2, 3]);

    const players = await Promise.all(Array.from({ length: 5 }, () => newPlayer(KALLISTE)));
    await Promise.all(players.map((p) => give(p.houseId, 'olive_oil', 20)));
    const [small] = await visit(model, 100, 120, -1, 24, 7);
    const deals = await Promise.all(players.map((p) => counter(via, p.user, small, 20, 103)));
    const outcomes = deals.map((reply) => (reply.status === 200 ? 'ok' : codeOf(reply))).sort();
    expect(outcomes).toEqual([...Array<string>(3).fill('OFFER_EXHAUSTED'), 'ok', 'ok']);
    const served = await sql<{
      n: string;
    }>`select coalesce(sum(quantity), 0) as n from game.stock_ledger
      where merchant_offer_id = ${small}`.execute(db);
    expect(Number(served.rows[0]?.n)).toBe(40);
  });
});
