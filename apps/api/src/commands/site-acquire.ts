import {
  SITE_ACQUIRE_ERROR_CODES,
  siteAcquireInputSchema,
  siteAcquireOutputSchema,
} from '@oikos/contracts';
import { cityTerroirAdmits } from '@oikos/config';
import { laborIsLimited, lockCityLabor, workersAvailable } from '../labor';
import { defineCommand, type CommandResult } from '../registry';
import { accountHouseId } from '@oikos/operations';

const refuse = (code: string, message: string): CommandResult<never> => ({
  ok: false,
  error: { code, message },
});

/**
 * La maison acquiert un site dans sa cité (docs/specs/04-systemes-gestion.md, 4.1 et 4.2). Le type du
 * site est celui de la recette choisie ; son prix, fixé par la configuration, est détruit (puits
 * `sink_site_acquisition`). Le nombre de sites est borné par le niveau du siège. Une production primaire
 * doit être du terroir de la cité (6.1) ; un atelier est admis partout. La cité doit offrir les
 * travailleurs de sa recette (4.4, #258) : sinon refus, sans rien payer.
 */
export const siteAcquire = defineCommand({
  name: 'site.acquire',
  input: siteAcquireInputSchema,
  output: siteAcquireOutputSchema,
  errors: SITE_ACQUIRE_ERROR_CODES,
  // La base fait foi sous concurrence : le compte d'une maison ne passe jamais sous zéro.
  errorByConstraint: {
    accounts_no_overdraft: { code: 'INSUFFICIENT_FUNDS', message: 'Not enough money.' },
  },
  async handler({ trx, userId, emit, configAt, now }, input) {
    // Recette, terroir et prix de la version en vigueur à l'instant de la base, lus dans la transaction (#234).
    const config = await configAt(now);
    // Verrouille la maison : deux acquisitions simultanées se suivent, la limite est comptée juste.
    // `FOR NO KEY UPDATE` et non `FOR UPDATE` : un achat à l'agora verrouille le compte puis insère un
    // ordre, dont la clé étrangère demande `FOR KEY SHARE` sur la maison. Avec `FOR UPDATE`, les deux
    // commandes s'attendraient l'une l'autre (interblocage, erreur interne).
    const house = await trx
      .selectFrom('game.houses')
      .select(['id', 'world_id'])
      .where('id', '=', accountHouseId(userId))
      .forNoKeyUpdate()
      .executeTakeFirst();
    if (!house) return refuse('HOUSE_NOT_FOUND', 'This account has no house.');
    const recipe = config.recipes.find((candidate) => candidate.id === input.recipeId);
    if (!recipe) return refuse('RECIPE_NOT_FOUND', 'Unknown recipe.');
    const citizenship = await trx
      .selectFrom('game.citizenships as c')
      .innerJoin('game.cities as city', 'city.id', 'c.city_id')
      .select(['c.city_id', 'city.slug'])
      .where('c.house_id', '=', house.id)
      .executeTakeFirstOrThrow();
    const city = config.cities.find((candidate) => candidate.id === citizenship.slug);
    if (!cityTerroirAdmits(city, recipe))
      return refuse('RECIPE_NOT_IN_TERROIR', 'This production does not grow in this city.');

    // Toute maison est au premier niveau de siège tant que le siège n'évolue pas.
    const limit = config.sites.limitByHeadquartersLevel[0] ?? 0;
    const owned = await trx
      .selectFrom('game.sites')
      .select((expression) => expression.fn.countAll<string>().as('n'))
      .where('house_id', '=', house.id)
      .executeTakeFirstOrThrow();
    if (Number(owned.n) >= limit)
      return refuse('SITE_LIMIT_REACHED', 'This house already runs as many sites as it may.');

    const costOboles = config.sites.acquisitionCostOboles[recipe.siteType];
    // Le prix affiché fait foi : un autre tarif (configuration activée entre-temps) n'est pas prélevé.
    if (input.expectedCostOboles !== undefined && input.expectedCostOboles !== costOboles)
      return refuse('PRICE_CHANGED', `This site now costs ${costOboles} oboles.`);
    // Le verrou du marché du travail de la cité avant la trésorerie, que la clôture peut tenir.
    if (laborIsLimited(config) && recipe.workers > 0) {
      await lockCityLabor(trx, citizenship.city_id);
      const city = { id: citizenship.city_id, slug: citizenship.slug };
      if (!(await workersAvailable(trx, config, city, recipe.workers)))
        return refuse('NO_WORKERS_AVAILABLE', 'This city has no workers left for this site.');
    }
    const account = await trx
      .selectFrom('game.accounts')
      .select(['id', 'balance'])
      .where('house_id', '=', house.id)
      .where('kind', '=', 'house')
      .forUpdate()
      .executeTakeFirstOrThrow();
    if (Number(account.balance) < costOboles)
      return refuse('INSUFFICIENT_FUNDS', 'Not enough money.');
    const sink = await trx
      .selectFrom('game.accounts')
      .select('id')
      .where('world_id', '=', house.world_id)
      .where('system_key', '=', 'sink_site_acquisition')
      .executeTakeFirstOrThrow();

    const site = await trx
      .insertInto('game.sites')
      .values({
        world_id: house.world_id,
        house_id: house.id,
        city_id: citizenship.city_id,
        recipe_id: recipe.id,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    const entry = await trx
      .insertInto('game.ledger_entries')
      .values({
        world_id: house.world_id,
        kind: 'site.acquire',
        meta: JSON.stringify({ houseId: house.id, siteId: site.id }),
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await trx
      .insertInto('game.ledger_lines')
      .values([
        { entry_id: entry.id, account_id: account.id, amount: -costOboles },
        { entry_id: entry.id, account_id: sink.id, amount: costOboles },
      ])
      .execute();

    emit({
      type: 'SiteAcquired',
      payload: {
        siteId: site.id,
        houseId: house.id,
        cityId: citizenship.city_id,
        recipeId: recipe.id,
        siteType: recipe.siteType,
        costOboles,
      },
    });
    return {
      ok: true,
      data: { siteId: site.id, recipeId: recipe.id, siteType: recipe.siteType, costOboles },
    };
  },
});
