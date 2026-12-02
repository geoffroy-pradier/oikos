import type { AccountSetLocaleOutput } from '@oikos/contracts';
import { sendCommand } from './api';
import { LANGUAGES, type Language } from './i18n';
import { pendingLanguage, storeLanguage, storePendingLanguage } from './preferences';
import { supabase } from './supabase';

/**
 * Langue du compte (docs/specs/10-ux-ui.md, Navigation ; #756) : choisie à la première visite d'après le navigateur,
 * changée ensuite, elle suit le compte d'un appareil à l'autre. Le client l'envoie par `account.setLocale` au premier
 * choix et à chaque changement, et l'applique à l'ouverture d'une session.
 */

/** Ce que ce module demande de l'instance d'i18next. */
export interface LanguageTarget {
  language: string;
  changeLanguage(language: string): unknown;
}

/**
 * Recopie la langue du compte dans ses métadonnées de Supabase Auth (`locale`), que lit le gabarit du courriel de
 * connexion (#757, `packages/db/supabase/templates`) : le prochain lien arrive dans la langue du compte. Au mieux : un
 * échec ne change rien, la langue du compte reste celle de `game.account_locales`.
 */
async function mirrorLanguage(language: Language): Promise<void> {
  try {
    await supabase.auth.updateUser({ data: { locale: language } });
  } catch {
    // Au mieux : le courriel suivant partira dans la langue de l'écran de connexion.
  }
}

/** Nombre de choix faits sur cet appareil : une lecture du compte partie avant le dernier ne le défait pas. */
let choices = 0;
/** Envois en file : l'API reçoit les langues dans l'ordre où elles ont été choisies. */
let queue: Promise<unknown> = Promise.resolve();

/**
 * Envoie une langue au compte ; elle reste à envoyer sur cet appareil tant que l'API ne l'a pas prise. Seule la réponse
 * de l'envoi du dernier choix l'efface : un envoi ancien qui réussit ne dit rien d'un choix fait depuis, même de la
 * même langue, dont l'envoi peut encore échouer.
 */
export function sendLanguage(language: Language, accessToken: string): Promise<void> {
  const choice = choices;
  const sent = queue.then(async () => {
    const response = await sendCommand<AccountSetLocaleOutput>(
      'account.setLocale',
      { locale: language },
      accessToken,
    );
    if (response.ok && choices === choice && pendingLanguage() === language)
      storePendingLanguage(null);
    if (response.ok) await mirrorLanguage(language);
  });
  queue = sent;
  return sent;
}

/**
 * Choix du joueur, dans l'en-tête ou les Réglages : appliqué et mémorisé sur l'appareil, puis envoyé au compte si une
 * session est ouverte ; sinon il partira à la prochaine ouverture de session, et l'emportera sur celle du compte.
 */
export function chooseLanguage(
  language: Language,
  accessToken: string | undefined,
  target: LanguageTarget,
): Promise<void> {
  choices += 1;
  storeLanguage(language);
  storePendingLanguage(language);
  void target.changeLanguage(language);
  return accessToken ? sendLanguage(language, accessToken) : Promise.resolve();
}

/**
 * À l'ouverture d'une session. Un choix de cet appareil que le compte n'a pas pris part d'abord, et l'emporte. Sinon,
 * la langue du compte s'applique ici ; un compte qui n'en a pas encore reçoit celle de l'appareil (premier choix :
 * celle du navigateur, ou celle choisie avant la connexion). Une lecture en échec ne change rien.
 */
export async function syncAccountLanguage(
  accessToken: string,
  target: LanguageTarget,
): Promise<void> {
  const pending = pendingLanguage();
  if (pending) return sendLanguage(pending, accessToken);
  const started = choices;
  const read = await supabase
    .from('my_locale')
    .select('locale')
    .maybeSingle()
    .then(
      (response) => response,
      () => null,
    );
  if (!read || read.error || started !== choices) return;
  const current = LANGUAGES.find((language) => language === target.language) ?? 'fr';
  const stored = (read.data as { locale?: unknown } | null)?.locale;
  const account = LANGUAGES.find((language) => language === stored);
  if (!read.data) return sendLanguage(current, accessToken);
  if (account && account !== current) {
    storeLanguage(account);
    void target.changeLanguage(account);
  }
  if (account) await mirrorLanguage(account);
}

/**
 * À la fermeture d'une session : un choix que le compte n'a pas reçu ne s'applique pas au compte suivant sur cet
 * appareil, et une lecture encore en cours ne s'applique plus.
 */
export function forgetPendingLanguage(): void {
  choices += 1;
  storePendingLanguage(null);
}
