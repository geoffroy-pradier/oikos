import {
  ACCOUNT_SET_LOCALE_ERROR_CODES,
  accountSetLocaleInputSchema,
  accountSetLocaleOutputSchema,
} from '@oikos/contracts';
import { defineCommand } from '../registry';

/**
 * Le compte choisit sa langue (docs/specs/10-ux-ui.md, Exigences ; #756) : posée au premier choix, changée ensuite,
 * dans `game.account_locales`, que seul le compte lit. Ouverte même à un compte suspendu ou exclu : lire ses sanctions
 * dans sa langue n'est pas jouer. L'événement `AccountLocaleSet` ne part que si la langue change.
 */
export const accountSetLocale = defineCommand({
  name: 'account.setLocale',
  input: accountSetLocaleInputSchema,
  output: accountSetLocaleOutputSchema,
  errors: ACCOUNT_SET_LOCALE_ERROR_CODES,
  moderation: 'exempt',
  async handler({ trx, userId, emit }, input) {
    // Une seule écriture, qui pose la langue ou la remplace si elle diffère, et ne rend une ligne que dans ces deux
    // cas. Sous deux premiers choix simultanés, le second attend le premier puis compare à sa langue : l'événement
    // ne part qu'une fois par changement réel.
    const changed = await trx
      .insertInto('game.account_locales')
      .values({ user_id: userId, locale: input.locale })
      .onConflict((conflict) =>
        conflict
          .column('user_id')
          .doUpdateSet({ locale: (eb) => eb.ref('excluded.locale') })
          .where('game.account_locales.locale', '<>', input.locale),
      )
      .returning('locale')
      .executeTakeFirst();
    if (changed) emit({ type: 'AccountLocaleSet', payload: { userId, locale: input.locale } });
    return { ok: true, data: { locale: input.locale } };
  },
});
