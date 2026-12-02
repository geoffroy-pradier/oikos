import { randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import { describe, expect, it } from 'vitest';
import { db, newCity, newHouse, owner } from '../cosmetics.integration-fixtures';
import { hubrisBalance } from './hubris';

// Pic de la jauge d'Hybris du banc (#1429, docs/specs/07-dieux-faveur-evenements.md 7.2) : plusieurs écritures dans un même
// jour de jeu, insérées dans un ordre différent, donnent le même pic et le même palier.
describe('pic de la jauge d’Hybris', () => {
  it('ne dépend pas de l’ordre des écritures d’un même jour de jeu', async () => {
    const { worldId, cityId } = await newCity();
    const gains = await newHouse(cityId, 'Gains');
    const decay = await newHouse(cityId, 'Déclin');
    const versionId = randomUUID();
    await sql`insert into config.versions (id, payload) values (${versionId}, '{}')`.execute(owner);
    // Jour 9 : +2 000. Jour 10 : +1 200, -1 000 et -130 (fin de jour : 2 070). Jour 11 : +100 et -30 (fin de jour : 2 140).
    const day = [
      [9, 'wealth', 2_000],
      [10, 'market_share', 1_200],
      [10, 'offering', -1_000],
      [10, 'decay', -130],
      [11, 'wealth', 100],
      [11, 'decay', -30],
    ] as const;
    // Comme la clôture : les lignes d'abord, la clôture de leur jour dans la même transaction.
    await owner.transaction().execute(async (trx) => {
      const insert = async (
        houseId: string,
        rows: readonly (readonly [number, string, number])[],
      ) => {
        for (const [gameDay, cause, amount] of rows) {
          await sql`insert into game.hubris_ledger (world_id, house_id, amount, cause, game_day)
            values (${worldId}, ${houseId}, ${amount}, ${cause}, ${gameDay})`.execute(trx);
        }
      };
      await insert(gains.houseId, day);
      // Les mêmes lignes, les baisses du jour 10 avant son gain : un autre ordre d'insertion.
      await insert(decay.houseId, [day[0], day[2], day[3], day[1], day[4], day[5]]);
      for (const gameDay of [9, 10, 11]) {
        await sql`insert into game.daily_closes (world_id, game_day, close_at, config_version_id)
          values (${worldId}, ${gameDay}, now() - interval '1 hour', ${versionId})`.execute(trx);
      }
    });

    const { houses } = await hubrisBalance({ db, worldId });
    const peak = (id: string) => houses.find((house) => house.houseId === id);
    // Le pic est un solde de fin de jour ; le gain de 1 200 posé avant les baisses (3 200, palier 2) n'est pas un état de la jauge.
    expect(peak(gains.houseId)).toMatchObject({ peak: 2_140, peakTier: 1, market: 1_200 });
    expect(peak(decay.houseId)).toMatchObject({ peak: 2_140, peakTier: 1, market: 1_200 });
  });
});
