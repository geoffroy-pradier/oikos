import { COSMETIC_SLOT, isCosmetic } from '@oikos/config';
import {
  PROFILE_SET_COSMETIC_ERROR_CODES,
  profileSetCosmeticInputSchema,
  profileSetCosmeticOutputSchema,
} from '@oikos/contracts';
import { accountHouseId } from '@oikos/operations';
import { sql } from 'kysely';
import { defineCommand, type CommandResult } from '../registry';

const refuse = (code: (typeof PROFILE_SET_COSMETIC_ERROR_CODES)[number], message: string) =>
  ({ ok: false, error: { code, message } }) satisfies CommandResult<never>;

/**
 * La maison du compte porte un cosmétique à un emplacement, ou revient au dessin de sa fondation (9 ; #753). Le
 * cosmétique doit être un droit en cours du compte, accordé par une commande payée : la base le vérifie aussi
 * (`house_cosmetics_owned`), sous un droit retiré entre-temps. Un dessin, rien de plus : ni grand livre, ni stock, ni
 * Timè, ni Charis, ni Hybris. Une seule écriture, qui ne touche que l'emplacement demandé : deux choix simultanés
 * d'emplacements différents se gardent tous les deux. L'événement ne part que si le choix change.
 */
export const profileSetCosmetic = defineCommand({
  name: 'profile.setCosmetic',
  input: profileSetCosmeticInputSchema,
  output: profileSetCosmeticOutputSchema,
  errors: PROFILE_SET_COSMETIC_ERROR_CODES,
  errorByConstraint: {
    house_cosmetics_owned: {
      code: 'NOT_OWNED',
      message: 'This account does not own this cosmetic.',
    },
  },
  async handler({ trx, userId, emit }, { slot, cosmetic }) {
    if (cosmetic !== null && !(isCosmetic(cosmetic) && COSMETIC_SLOT[cosmetic] === slot))
      return refuse('UNKNOWN_COSMETIC', 'No such cosmetic for this slot.');
    const house = await trx
      .selectFrom('game.houses')
      .select('id')
      .where('id', '=', accountHouseId(userId))
      .executeTakeFirst();
    if (!house) return refuse('HOUSE_NOT_FOUND', 'This account has no house.');
    let changed: { house_id: string } | undefined;
    if (cosmetic === null) {
      changed = await trx
        .updateTable('game.house_cosmetics')
        .set(slot === 'blazon' ? { blazon: null } : { frame: null })
        .where('house_id', '=', house.id)
        .where(slot, 'is not', null)
        .returning('house_id')
        .executeTakeFirst();
    } else {
      const owned = await trx
        .selectFrom('game.entitlements')
        .select('id')
        .where('user_id', '=', userId)
        .where('entitlement', '=', cosmetic)
        .where('starts_at', '<=', sql<Date>`now()`)
        .where((eb) => eb.or([eb('ends_at', 'is', null), eb('ends_at', '>', sql<Date>`now()`)]))
        .executeTakeFirst();
      if (!owned) return refuse('NOT_OWNED', 'This account does not own this cosmetic.');
      changed = await trx
        .insertInto('game.house_cosmetics')
        .values({ house_id: house.id, [slot]: cosmetic })
        .onConflict((conflict) =>
          conflict
            .column('house_id')
            .doUpdateSet(slot === 'blazon' ? { blazon: cosmetic } : { frame: cosmetic })
            .where(`game.house_cosmetics.${slot}`, 'is distinct from', cosmetic),
        )
        .returning('house_id')
        .executeTakeFirst();
    }
    if (changed) emit({ type: 'CosmeticChosen', payload: { houseId: house.id, slot, cosmetic } });
    return { ok: true, data: { houseId: house.id, slot, cosmetic } };
  },
});
