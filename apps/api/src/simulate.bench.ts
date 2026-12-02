import { sql } from 'kysely';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { openBench } from './balance/city';
import { recipeMargins } from './balance/measures';
import { compare, indicatorsOf, type Indicators } from './balance/report';
import { playWorld } from './balance/run';
import { SCENARIO, SLUGS, WINDOW, worldConfig } from './balance/world';

/*
 * Simulateur d'équilibrage (#284) : mêmes graine et configuration, même rapport. Deux parties courtes du banc
 * des quatre cités, sur la même graine, rendent les mêmes indicateurs, donc un rapport sans aucun écart ; les
 * deux joueraient le même monde neuf chacun, ce que fait la commande pour la référence et la candidate. Sur la mer de
 * la configuration, pertes comprises : le tirage d'une perte suit le rang du voyage dans le monde, que la graine et le
 * déroulé fixent, et non son identifiant (#1268).
 */
const bench = openBench({ config: worldConfig });
beforeAll(() => bench.start());
afterAll(() => bench.stop());

/**
 * Orders, then trades, of a run, each in the order of its own sequence, then voyages in the order of their rank in
 * the world (#1268) with their risk and outcome, houses and cities by rank, without identifiers. The two sequences
 * are distinct and shared by all worlds: their interleaving says nothing.
 */
const traces: string[][] = [];
const trace = async (run: Awaited<ReturnType<typeof playWorld>>) => {
  const houses = run.houses.map((house) => house.houseId);
  const cities = run.cities.map((city) => city.cityId);
  const rows = await sql<{ line: string }>`
    select * from (
      select 1 as kind, o.seq as seq, 'order ' || o.city_id || ' ' || o.house_id || ' ' || o.side || ' ' || o.good_id || ' ' || o.price || ' ' || o.quantity || ' ' || o.status as line
        from game.orders o where o.world_id = ${run.world.worldId}
      union all
      select 2, t.seq, 'trade ' || o.city_id || ' ' || coalesce(b.house_id::text, 'npc') || ' ' || o.house_id || ' ' || o.good_id || ' ' || t.price || ' ' || t.quantity
        from game.trades t join game.orders o on o.id = t.sell_order_id left join game.orders b on b.id = t.buy_order_id
        where t.world_id = ${run.world.worldId}
      union all
      select 3, v.world_rank, 'voyage ' || v.world_rank || ' ' || v.from_city_id || ' ' || v.to_city_id || ' ' || v.house_id || ' ' || v.loss_risk_bps || ' '
          || case when exists (select 1 from game.stock_ledger l where l.voyage_id = v.id and l.to_system = 'lost_at_sea') then 'lost'
                  when v.arrived_at is null then 'at-sea' else 'arrived' end
        from game.voyages v where v.world_id = ${run.world.worldId}) x order by kind, seq`.execute(
    run.world.db,
  );
  const rank = (line: string) =>
    line
      .split(' ')
      .map((word) => {
        const house = houses.indexOf(word);
        const city = cities.indexOf(word);
        return house >= 0 ? `h${house}` : city >= 0 ? `c${city}` : word;
      })
      .join(' ');
  traces.push(rows.rows.map((row) => rank(row.line)));
};

const indicators = async (seed: string): Promise<Indicators> => {
  const run = await playWorld(bench, { warmup: 3, measured: 4, seed });
  await trace(run);
  const margins = recipeMargins(run.days.slice(-WINDOW));
  return indicatorsOf(run.days, margins, SLUGS, WINDOW);
};

/**
 * Graine des deux parties. Le tirage des pertes suit la graine (#1268) et, depuis #1107, passe par un HMAC de clé la
 * graine du monde : à `graine-simulateur-a`, la partie ne perd plus rien. À cette graine, le voyage de rang 41, chargé,
 * à 24 points de risque, tire 21 et perd sa cargaison.
 */
const SEED = 'graine-simulateur-c';

/** Durée maximale du test, selon le scénario : 10 minutes à quatre cités, 30 à douze. */
const TIMEOUT = SCENARIO.simulatorMinutes * 60_000;

it('mêmes graine et configuration : même rapport', { timeout: TIMEOUT }, async () => {
  // En parallèle, comme la commande joue ses deux parties (ADR 0012) : sur une même base, deux mondes neufs, même graine.
  const [first, second] = await Promise.all([indicators(SEED), indicators(SEED)]);
  expect(Object.keys(first).length).toBeGreaterThan(50);
  // Les ordres et les échanges d'abord, dans leur ordre : la première divergence nomme sa cause mieux qu'un écart de rapport.
  const [a = [], b = []] = traces;
  expect(a.length).toBeGreaterThan(0);
  // La mer de la configuration, pertes comprises (#1268) : des voyages, chacun à son risque, et ce qu'ils ont perdu.
  // La partie est déterministe : à cette graine (`SEED`), 141 voyages et une cargaison perdue en mer, que la seconde partie
  // doit perdre aussi. Un changement du banc qui n'en perd plus doit choisir une autre graine, qui en perd une.
  const voyages = a.filter((line) => line.startsWith('voyage '));
  const lost = voyages.filter((line) => line.endsWith(' lost'));
  expect(
    voyages.filter((line) => !line.endsWith(' 0 arrived') && !line.endsWith(' 0 at-sea')),
  ).not.toEqual([]);
  expect(lost.length, 'cargaisons perdues en mer').toBeGreaterThan(0);
  console.info(`simulate: ${voyages.length} voyages, ${lost.length} lost at sea`);
  const at = a.findIndex((line, index) => line !== b[index]);
  expect(
    at < 0 && a.length === b.length ? 'same' : `first difference at ${at}: ${a[at]} | ${b[at]}`,
  ).toBe('same');
  expect(second).toEqual(first);
  const report = compare(first, second, { seed: SEED, days: 4 });
  expect(Object.values(report.deltas).every((delta) => delta === null || delta === 0)).toBe(true);
});
