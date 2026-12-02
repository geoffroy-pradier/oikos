import {
  cityStartingRecipeId,
  shipRoute,
  worldEventsIssues,
  type WorldEvents,
} from '@oikos/config';
import { describe, expect, it } from 'vitest';
import { eventDaySeed } from '@oikos/engine';
import { olympiadOfGameDay, planWorldEvents } from '@oikos/sim';
import { benchFirstDay, config, recipeOf } from './city';
import {
  benchGames,
  benchMerchants,
  EVENTS_TRIAL,
  eventsConfig,
  POPULATION_DIVISOR,
  GAMES_REWARD_OBOLES,
  linkedCities,
  LOSS_TRIAL,
  MEASURED,
  SCENARIOS,
  WARMUP,
  WINDOW,
  WORLD_SEED,
} from './world';

/*
 * Scénarios du banc (#712) : chaque cité a ses maisons, que la configuration admet, et reçoit chaque bien du panier
 * de l'indice, de ses maisons ou d'un armateur, par des routes qui existent.
 */
describe.each(Object.values(SCENARIOS))('scénario des $name', (scenario) => {
  it('chaque cité a au moins une maison, née sur son site de départ et qui ne récolte que dans son terroir', () => {
    expect(scenario.config.cities.map((city) => city.id)).toEqual([...scenario.slugs]);
    for (const slug of scenario.slugs) {
      const terroir = config.cities.find((city) => city.id === slug)?.terroir ?? [];
      const roles = scenario.settlements[slug] ?? [];
      expect(roles.length, slug).toBeGreaterThan(0);
      for (const role of roles) {
        expect(role.sites[0], `${slug} ${role.name}`).toBe(cityStartingRecipeId(config, slug));
        expect(role.sites.length, `${slug} ${role.name}`).toBeLessThanOrEqual(4);
        for (const id of role.sites.filter((each) => recipeOf(each).inputs.length === 0))
          expect(terroir, `${slug} ${role.name} ${id}`).toContain(id);
      }
    }
  });

  it('chaque cité reçoit chaque bien du panier, de ses maisons, d’un armateur ou de la maison PNJ qui le tient', () => {
    for (const slug of scenario.slugs) {
      const held = scenario.npcHeld.filter((chain) => chain.slug === slug);
      const goods = new Set([
        ...held.flatMap(
          (chain) =>
            scenario.config.npcHouses[slug]?.chains.find((each) => each.id === chain.chainId)
              ?.goodId ?? [],
        ),
        ...(scenario.settlements[slug] ?? []).flatMap((role) =>
          role.sites.flatMap((id) => recipeOf(id).outputs.map((stack) => stack.goodId)),
        ),
        ...scenario.carriers.flatMap((spec) => [
          ...(spec.home === slug ? spec.toHome : []),
          ...(spec.source === slug ? spec.toSource : []),
        ]),
      ]);
      for (const { goodId } of config.priceIndex.basket)
        expect(goods.has(goodId), `${slug} : ${goodId}`).toBe(true);
    }
  });

  it('un armateur ravitaille chaque cité de chaque bien vital que son terroir ne produit pas (6.1, #714)', () => {
    // Biens vitaux dont la matière première, ou l'intrant, manque au terroir : blé, poisson, sel, bois du charbon.
    const raw = { wheat: 'grow_wheat', fish: 'catch_fish', salt: 'rake_salt', wood: 'fell_wood' };
    const carried = (slug: string) =>
      new Set(
        scenario.carriers.flatMap((spec) => [
          ...(spec.home === slug ? spec.toHome : []),
          ...(spec.source === slug ? spec.toSource : []),
        ]),
      );
    for (const slug of scenario.slugs) {
      const terroir = config.cities.find((city) => city.id === slug)?.terroir ?? [];
      const missing = Object.entries(raw).filter(([, recipeId]) => !terroir.includes(recipeId));
      // Le bois du charbon vient de la cité ou d'un voisin : le banc ne le porte que vers Gamelia (`wood`).
      for (const [goodId] of missing.filter(([goodId]) => goodId !== 'wood'))
        expect(carried(slug).has(goodId), `${slug} : aucun armateur ne lui porte ${goodId}`).toBe(
          true,
        );
    }
  });

  it('un armateur navigue sur une route, ou par une escale quand aucune route ne relie ses deux cités', () => {
    for (const { home, source, via } of scenario.carriers)
      if (via) {
        expect(shipRoute(config, home, source), `${home}–${source}`).toBeUndefined();
        expect(shipRoute(config, home, via), `${home}–${via}`).toBeDefined();
        expect(shipRoute(config, via, source), `${via}–${source}`).toBeDefined();
      } else expect(shipRoute(config, home, source), `${home}–${source}`).toBeDefined();
  });
});

describe('scénario des douze cités', () => {
  it('joue les douze cités de la configuration, chacune au huitième de sa population', () => {
    const { twelve } = SCENARIOS;
    expect([...twelve.slugs].sort()).toEqual(config.cities.map((city) => city.id).sort());
    for (const city of twelve.config.cities)
      expect(city.population['thetes'], city.id).toBe(
        Math.round(
          (config.cities.find((each) => each.id === city.id)?.population['thetes'] ?? 0) / 8,
        ),
      );
  });
});

describe.each(Object.values(SCENARIOS))(
  'maisons PNJ de secours du scénario des $name (#717)',
  (scenario) => {
    it('celles de la configuration, sites divisés comme la population, sans règle de récolte', () => {
      for (const [slug, city] of Object.entries(scenario.config.npcHouses)) {
        expect(scenario.slugs, slug).toContain(slug);
        for (const chain of city.chains) {
          const initial = config.npcHouses[slug]?.chains.find((each) => each.id === chain.id);
          for (const [recipeId, count] of Object.entries(chain.sites))
            expect(count, `${slug}/${chain.id}`).toBe(
              Math.ceil((initial?.sites[recipeId] ?? 0) / 8),
            );
          expect(
            Object.values(chain.rules ?? {})
              .flat()
              .map((rule) => rule.kind),
            `${slug}/${chain.id}`,
          ).not.toContain('collect');
        }
      }
      // Toutes les cités du scénario qui ont des filières de secours dans la configuration les jouent.
      expect(Object.keys(scenario.config.npcHouses).sort()).toEqual(
        Object.keys(config.npcHouses)
          .filter((slug) => scenario.slugs.includes(slug))
          .sort(),
      );
    });

    it('une filière tenue par la maison PNJ ne l’est par aucune maison scriptée de sa cité', () => {
      for (const { slug, chainId } of scenario.npcHeld) {
        const chain = scenario.config.npcHouses[slug]?.chains.find((each) => each.id === chainId);
        expect(chain, `${slug}/${chainId}`).toBeDefined();
        const recipes = new Set(Object.keys(chain?.sites ?? {}));
        for (const role of scenario.settlements[slug] ?? [])
          expect(
            role.sites.filter((id) => recipes.has(id)),
            `${slug} ${role.name}`,
          ).toEqual([]);
      }
    });
  },
);

describe('cités liées par une ligne d’armateurs (#764)', () => {
  it('sont les bouts et l’escale des lignes qui touchent la cité, sans elle-même ni doublon', () => {
    const { carriers } = SCENARIOS.twelve;
    // Phrourion ravitaille Myrrhine, Agrotera et, par l'escale de Myrrhine, Chalkeia.
    expect(linkedCities(carriers, 'phrourion').sort()).toEqual([
      'agrotera',
      'chalkeia',
      'myrrhine',
    ]);
    // Une cité qu'aucune ligne ne touche n'en lie aucune.
    expect(linkedCities(carriers, 'inconnue')).toEqual([]);
  });
});

describe('pertes en mer du banc (#1244)', () => {
  type Routes = readonly { cities: readonly string[]; lossRiskBps?: number | undefined }[];
  const riskIn = (routes: Routes, a: string, b: string) =>
    routes.find(({ cities }) => cities.includes(a) && cities.includes(b))?.lossRiskBps;

  it('le banc des quatre cités relève le risque d’une seule route, au-delà de celui de la configuration', () => {
    const [a, b] = LOSS_TRIAL.cities;
    const played = SCENARIOS.four.config.ships.routes;
    expect(riskIn(played, a, b)).toBe(LOSS_TRIAL.lossRiskBps);
    expect(LOSS_TRIAL.lossRiskBps).toBeGreaterThan(riskIn(config.ships.routes, a, b) ?? Infinity);
    for (const route of played) {
      const [from, to] = route.cities as [string, string];
      if ([from, to].includes(a ?? '') && [from, to].includes(b ?? '')) continue;
      expect(route.lossRiskBps, `${from}-${to}`).toBe(riskIn(config.ships.routes, from, to));
    }
  });

  it('le banc des douze cités joue les risques de la configuration', () => {
    expect(SCENARIOS.twelve.config.ships.routes).toEqual(config.ships.routes);
  });

  it('les armateurs ont une marge de stock vers Halos, et vers Chalkeia à douze cités seulement', () => {
    expect(SCENARIOS.four.stockMarginDays).toEqual({ halos: 1 });
    expect(SCENARIOS.twelve.stockMarginDays).toEqual({ halos: 1, chalkeia: 1 });
  });
});

describe('Jeux du banc (#1188)', () => {
  const rank = (rewardOboles: number) => ({ rewardOboles, title: null });
  const rewards = (games: ReturnType<typeof benchGames>) =>
    games.events.map((event) => event.ranks.map((each) => each.rewardOboles));

  it('joue la configuration quand elle règle une récompense', () => {
    const own = { olympiadDays: 56, events: [{ id: 'sea_hours' as const, ranks: [rank(5)] }] };
    expect(benchGames(own)).toBe(own);
  });

  it('sinon règle le premier rang de chaque épreuve, ses autres rangs restant à zéro', () => {
    const zero = {
      olympiadDays: 56,
      events: [
        { id: 'sea_hours' as const, ranks: [rank(0), rank(0), rank(0)] },
        { id: 'operating_result' as const, ranks: [rank(0)] },
      ],
    };
    const played = benchGames(zero);
    expect(played.olympiadDays).toBe(56);
    expect(played.events.map((event) => event.id)).toEqual(['sea_hours', 'operating_result']);
    expect(rewards(played)).toEqual([[GAMES_REWARD_OBOLES, 0, 0], [GAMES_REWARD_OBOLES]]);
    // Sans épreuve ouverte, toutes le sont.
    const none = benchGames({ olympiadDays: 56, events: [] });
    expect(none.events.map((event) => event.id)).toEqual([
      'operating_result',
      'sea_hours',
      'liturgy_spending',
      'festival_spending',
    ]);
    expect(rewards(none)).toEqual(none.events.map(() => [GAMES_REWARD_OBOLES]));
  });

  it('refuse une configuration sans Jeux', () => {
    expect(() => benchGames(undefined)).toThrow('no games');
  });

  it("les jours du banc franchissent une bascule d'Olympiade, entre ses deux fenêtres de moyenne", () => {
    const olympiadDays = config.games?.olympiadDays ?? 0;
    const first = benchFirstDay();
    const days = WARMUP + MEASURED;
    const switches = [...Array(days).keys()].filter(
      (day) =>
        olympiadOfGameDay(first + day, olympiadDays) >
        olympiadOfGameDay(first + day - 1, olympiadDays),
    );
    expect(switches).toHaveLength(1);
    expect(switches[0]).toBeGreaterThanOrEqual(WARMUP + WINDOW);
    expect(switches[0]).toBeLessThan(days - WINDOW);
    expect(first + (switches[0] ?? 0)).toBe(20500);
  });

  /** Événements que planifie `rules` sur les jours du banc, avec la graine du banc : `jour du banc:modèle`. */
  const calendarOf = (rules: WorldEvents | undefined) => {
    const slugs = [...SCENARIOS.four.slugs];
    const routes = config.ships.routes
      .map((route) => route.cities)
      .filter((pair) => pair.every((slug) => slugs.includes(slug)));
    return [...Array(WARMUP + MEASURED).keys()].flatMap((day) => {
      const startDay = benchFirstDay() + day + (rules?.planningLeadDays ?? 0);
      return planWorldEvents({
        daySeed: eventDaySeed(WORLD_SEED, startDay),
        startDay,
        models: rules?.models ?? {},
        cities: slugs,
        routes: routes as [string, string][],
      }).map((event) => ({ day: startDay - benchFirstDay(), model: event.model }));
    });
  };

  it('au moins un événement du monde de la configuration commence sur les jours mesurés du banc (#1310)', () => {
    // Une propriété, non un calendrier figé : un calibrage des probabilités ou des durées déplace les tirages, et ce qu'il
    // déplace n'est pas le sujet de ce test. Le banc exige lui aussi des événements planifiés (`balance-world.bench.ts`).
    const measured = calendarOf(config.worldEvents).filter(
      ({ day }) => day >= WARMUP && day < WARMUP + MEASURED,
    );
    expect(measured.length).toBeGreaterThan(0);
  });

  it('les événements du banc des événements couvrent la bonne année et la caravane sur les jours mesurés (#1310)', () => {
    const measured = calendarOf(EVENTS_TRIAL).filter(
      ({ day }) => day >= WARMUP && day < WARMUP + MEASURED,
    );
    for (const model of ['good_year', 'caravan'])
      expect(
        measured.filter((event) => event.model === model).length,
        model,
      ).toBeGreaterThanOrEqual(2);
    // Aucun autre modèle : la sécheresse et la tempête ne troublent pas ce banc, le banc des quatre cités les joue.
    expect(Object.keys(EVENTS_TRIAL.models).sort()).toEqual(['caravan', 'good_year']);
    // La configuration du banc est valide : la caravane demande des biens du panier d'une classe de PNJ.
    const basket = new Set(config.npcClasses.flatMap((c) => c.basket.map((entry) => entry.goodId)));
    expect(worldEventsIssues(EVENTS_TRIAL, basket)).toEqual([]);
    // Elle ne change rien d'autre à la configuration des quatre cités.
    expect({ ...eventsConfig, worldEvents: undefined }).toEqual({
      ...SCENARIOS.four.config,
      worldEvents: undefined,
    });
  });
});

describe('marchands du banc (#765)', () => {
  it('ceux de la configuration, quantités divisées comme la population, arrondies au-dessus ; le reste tel quel', () => {
    const played = benchMerchants(config.merchants);
    const models = Object.entries(config.merchants?.models ?? {});
    expect(models.length).toBeGreaterThan(0);
    expect(played?.planningLeadDays).toBe(config.merchants?.planningLeadDays);
    for (const [id, model] of models) {
      const bench = played?.models[id];
      expect(bench?.probabilityBps).toBe(model.probabilityBps);
      expect([bench?.minDays, bench?.maxDays]).toEqual([model.minDays, model.maxDays]);
      model.offers.forEach((offer, index) => {
        const scaled = bench?.offers[index];
        expect(scaled?.minQuantity).toBe(Math.ceil(offer.minQuantity / POPULATION_DIVISOR));
        expect(scaled?.maxQuantity).toBe(Math.ceil(offer.maxQuantity / POPULATION_DIVISOR));
        expect([scaled?.goodId, scaled?.side, scaled?.minPriceBps, scaled?.maxPriceBps]).toEqual([
          offer.goodId,
          offer.side,
          offer.minPriceBps,
          offer.maxPriceBps,
        ]);
      });
    }
    expect(benchMerchants(undefined)).toBeUndefined();
    // Le scénario joue ces marchands.
    expect(SCENARIOS.four.config.merchants).toEqual(played);
    expect(SCENARIOS.twelve.config.merchants).toEqual(played);
  });
});
