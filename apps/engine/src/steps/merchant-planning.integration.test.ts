import { randomUUID } from 'node:crypto';
import {
  createConfigLoader,
  ensureInitialConfig,
  INITIAL_CONFIG,
  type GameConfig,
  type LoadedConfig,
} from '@oikos/config';
import { createDb, serviceRoleUrl } from '@oikos/db';
import { dailyCloseAt, gameDayAt, planMerchantVisits } from '@oikos/sim';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runDailyClose, type CloseStep } from '../close';
import { CLOSE_STEPS } from '../close-steps';
import { merchantPlanning } from './merchant-planning';
import { eventDaySeed } from './world-event-planning';

// Planification des escales des marchands PNJ à la clôture (#744), contre Supabase local. Chaque test a son monde.
const DATABASE_URL =
  process.env['DATABASE_URL'] ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const db = createDb(serviceRoleUrl(DATABASE_URL));
const owner = createDb(DATABASE_URL);
const initial = INITIAL_CONFIG as GameConfig;
const merchants = initial.merchants;
if (!merchants) throw new Error('merchants expected in the initial config');
// Délai différent de celui de la configuration initiale : un délai écrit en dur dans l'étape se verrait.
const LEAD = 4;
if (merchants.planningLeadDays === LEAD)
  throw new Error('LEAD must differ from the initial config');
// Deux marchands certains : chaque jour planifié a ses deux escales. Sans événement du monde, pour lire seules les escales.
const certainly = (planningLeadDays: number): GameConfig => {
  const { phoenician } = merchants.models;
  if (!phoenician) throw new Error('phoenician expected');
  const models = { phoenician: { ...phoenician, probabilityBps: 10_000 } };
  const rest = structuredClone(initial);
  delete rest.worldEvents;
  // Huile à une autre référence que la configuration initiale : une étape qui lirait celle-ci se verrait (#1151).
  rest.goods = rest.goods.map((good) =>
    good.id === 'olive_oil'
      ? { ...good, referencePriceOboles: good.referencePriceOboles * 3 + 1 }
      : good,
  );
  return {
    ...rest,
    merchants: {
      planningLeadDays,
      models: { ...models, cretan: { ...phoenician, probabilityBps: 10_000 } },
    },
  };
};
const sure = certainly(LEAD);
let active: LoadedConfig;
const TODAY = gameDayAt(new Date(), initial.clock);
const close = (
  worldId: string,
  given: GameConfig,
  steps: readonly CloseStep[] = [merchantPlanning],
  gameDay = TODAY,
) =>
  runDailyClose(db, {
    worldId,
    gameDay,
    closeAt: dailyCloseAt(gameDay, initial.clock),
    config: { at: async () => ({ ...active, config: given }) },
    steps,
    now: new Date(),
  });
const visitsOf = (worldId: string) =>
  owner
    .selectFrom('game.merchant_visits as v')
    .innerJoin('game.cities as c', 'c.id', 'v.city_id')
    .select(['v.id', 'v.model', 'c.slug as city', 'v.planned_day', 'v.start_day', 'v.end_day'])
    .select(['v.starts_at', 'v.ends_at', 'v.seed'])
    .where('v.world_id', '=', worldId)
    .orderBy('v.start_day')
    .orderBy('v.model')
    .execute();
const offersOf = (visitId: string) =>
  owner
    .selectFrom('game.merchant_offers')
    .select(['good_id', 'side', 'quantity', 'price_oboles'])
    .where('visit_id', '=', visitId)
    .orderBy('side')
    .orderBy('good_id')
    .execute();

const bySideAndGood = (a: { side: string; goodId: string }, b: { side: string; goodId: string }) =>
  `${a.side} ${a.goodId}` < `${b.side} ${b.goodId}` ? -1 : 1;

beforeAll(async () => {
  await ensureInitialConfig(db, INITIAL_CONFIG);
  active = await createConfigLoader(db).at(new Date());
});
afterAll(() => Promise.all([db.destroy(), owner.destroy()]));

async function newWorld(seed: string, slugs = ['kalliste', 'elaia', 'atlantis']) {
  const worldId = randomUUID();
  const slug = `mer-${worldId.slice(0, 12)}`;
  await owner
    .insertInto('game.worlds')
    .values({ id: worldId, slug, name: 'Escales', seed })
    .execute();
  await owner
    .insertInto('game.cities')
    .values(slugs.map((city) => ({ world_id: worldId, slug: city, name: city })))
    .execute();
  return worldId;
}

describe('planification des escales des marchands à la clôture (#744)', () => {
  it('planifie au délai, avec ses offres, tirées de la graine du jour, aux instants des clôtures ; rejouée, rien de plus', async () => {
    const seed = randomUUID();
    const worldId = await newWorld(seed);
    const outcome = await close(worldId, sure, CLOSE_STEPS);
    const startDay = TODAY + LEAD;
    expect(outcome.summary['merchantPlanning']).toEqual({
      startDay,
      planned: 2,
      models: ['cretan', 'phoenician'],
    });
    // Les cités hors de la configuration (Atlantis) ne reçoivent personne ; prix au prix de référence en vigueur, celui
    // de la configuration passée à la clôture, qui diffère de l'initiale pour l'huile.
    const prices = new Map(sure.goods.map((good) => [good.id, good.referencePriceOboles]));
    expect(prices.get('olive_oil')).not.toBe(
      initial.goods.find((good) => good.id === 'olive_oil')?.referencePriceOboles,
    );
    const expected = planMerchantVisits({
      daySeed: eventDaySeed(seed, startDay),
      startDay,
      models: sure.merchants?.models ?? {},
      cities: ['kalliste', 'elaia'],
      referencePrice: (goodId) => prices.get(goodId),
    });
    const visits = await visitsOf(worldId);
    expect(visits.map(({ id: _id, ...visit }) => visit)).toEqual(
      expected.map((visit) => ({
        model: visit.model,
        city: visit.cityId,
        planned_day: TODAY,
        start_day: startDay,
        end_day: visit.endDay,
        starts_at: dailyCloseAt(startDay, initial.clock),
        ends_at: dailyCloseAt(visit.endDay, initial.clock),
        seed: eventDaySeed(seed, startDay),
      })),
    );
    for (const [index, visit] of visits.entries())
      expect(await offersOf(visit.id)).toEqual(
        [...(expected[index]?.offers ?? [])].sort(bySideAndGood).map((offer) => ({
          good_id: offer.goodId,
          side: offer.side,
          quantity: String(offer.quantity),
          price_oboles: String(offer.priceOboles),
        })),
      );
    const again = await close(worldId, sure, CLOSE_STEPS);
    expect([again.status, again.summary['merchantPlanning']]).toEqual([
      'skipped',
      outcome.summary['merchantPlanning'],
    ]);
    expect(await visitsOf(worldId)).toEqual(visits);
  });

  it('une escale déjà planifiée pour ce marchand et ce jour ne l’est pas deux fois', async () => {
    const worldId = await newWorld(randomUUID());
    // La clôture d'hier, à un délai d'un jour de plus, planifie le même jour de début que celle d'aujourd'hui.
    await close(worldId, certainly(LEAD + 1), [merchantPlanning], TODAY - 1);
    const today = await close(worldId, sure);
    expect(today.summary['merchantPlanning']).toEqual({
      startDay: TODAY + LEAD,
      planned: 0,
      models: [],
    });
    expect((await visitsOf(worldId)).map((visit) => visit.planned_day)).toEqual([
      TODAY - 1,
      TODAY - 1,
    ]);
  });

  it('clôture en retard sur un jour déjà commencé, probabilités nulles, ou sans section : rien', async () => {
    const worldId = await newWorld(randomUUID());
    const late = await close(worldId, certainly(1), [merchantPlanning], TODAY - 1);
    expect(late.summary['merchantPlanning']).toEqual({ startDay: TODAY, planned: 0, models: [] });
    // Probabilités nulles (paramètres neutres d'avant #765) : personne ne vient.
    const neutral = structuredClone(initial);
    neutral.merchants = {
      ...merchants,
      models: Object.fromEntries(
        Object.entries(merchants.models).map(([id, model]) => [
          id,
          { ...model, probabilityBps: 0 },
        ]),
      ),
    };
    expect((await close(worldId, neutral)).summary['merchantPlanning']).toEqual({
      startDay: TODAY + merchants.planningLeadDays,
      planned: 0,
      models: [],
    });
    const other = await newWorld(randomUUID());
    const older = structuredClone(sure);
    delete older.merchants;
    expect((await close(other, older)).summary).toEqual({
      merchantPlanning: { startDay: null, planned: 0, models: [] },
    });
    expect([...(await visitsOf(worldId)), ...(await visitsOf(other))]).toEqual([]);
  });
});
