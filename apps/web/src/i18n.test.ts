import {
  BANK_FOUND_ERROR_CODES,
  CHAT_OPEN_DIRECT_ERROR_CODES,
  CHAT_POST_ERROR_CODES,
  CHAT_REPORT_ERROR_CODES,
  CITY_CAST_OSTRACON_ERROR_CODES,
  CITY_CAST_VOTE_ERROR_CODES,
  CITY_PROPOSE_DECREE_ERROR_CODES,
  CITY_STAND_FOR_ELECTION_ERROR_CODES,
  CITY_VOTE_DECREE_ERROR_CODES,
  CITY_WITHDRAW_CANDIDACY_ERROR_CODES,
  COMMON_ERROR_CODES,
  CONFLICT_CONTRIBUTE_ERROR_CODES,
  FRAMEWORK_ERROR_CODES,
  HOUSE_CREATE_ERROR_CODES,
  HOUSE_RENAME_ERROR_CODES,
  LEAGUE_VOTE_HEGEMON_ERROR_CODES,
  MARKET_CANCEL_ORDER_ERROR_CODES,
  MARKET_PLACE_ORDER_ERROR_CODES,
  MODERATION_APPEAL_ERROR_CODES,
  PROPERTY_OFFER_ERROR_CODES,
  SITE_ACQUIRE_ERROR_CODES,
  SITE_COLLECT_ERROR_CODES,
  SITE_RESTART_ERROR_CODES,
  SITE_SET_RECIPE_ERROR_CODES,
  SHIP_ACQUIRE_ERROR_CODES,
  SHOP_CANCEL_SUBSCRIPTION_ERROR_CODES,
  SHOP_CHECKOUT_ERROR_CODES,
  STEWARD_DISMISS_ERROR_CODES,
  STEWARD_HIRE_ERROR_CODES,
  STEWARD_SET_RULES_ERROR_CODES,
  STEWARD_SUBMIT_INSTRUCTION_ERROR_CODES,
  TEMPLE_CONSULT_ORACLE_ERROR_CODES,
  TEMPLE_INVOKE_GRACE_ERROR_CODES,
  TEMPLE_MAKE_OFFERING_ERROR_CODES,
  VOYAGE_DEPART_ERROR_CODES,
  translationGaps,
} from '@oikos/contracts';
import { BLAZON_EMBLEMS, BLAZON_SHAPES, BLAZON_TINCTURES } from '@oikos/contracts';
import { INITIAL_CONFIG, SITE_TYPES, type GameConfig } from '@oikos/config';
import { describe, expect, it } from 'vitest';
import { detectLanguage } from './i18n';
import en from './locales/en.json';
import fr from './locales/fr.json';

function keys(node: unknown, prefix = ''): string[] {
  if (typeof node !== 'object' || node === null) return [prefix];
  return Object.entries(node).flatMap(([key, value]) =>
    keys(value, prefix ? `${prefix}.${key}` : key),
  );
}

describe('traductions', () => {
  it('fr et en ont exactement les mêmes clés et les mêmes variables : chaque écart est nommé (#756)', () => {
    expect(translationGaps({ fr, en })).toEqual([]);
  });

  it('chaque erreur métier et chaque élément de blason du contrat est traduit', () => {
    const expected = [
      ...[
        ...COMMON_ERROR_CODES,
        ...CHAT_OPEN_DIRECT_ERROR_CODES,
        ...CHAT_POST_ERROR_CODES,
        ...CHAT_REPORT_ERROR_CODES,
        ...CITY_CAST_OSTRACON_ERROR_CODES,
        ...CITY_CAST_VOTE_ERROR_CODES,
        ...CITY_PROPOSE_DECREE_ERROR_CODES,
        ...CITY_STAND_FOR_ELECTION_ERROR_CODES,
        ...CITY_VOTE_DECREE_ERROR_CODES,
        ...CITY_WITHDRAW_CANDIDACY_ERROR_CODES,
        ...CONFLICT_CONTRIBUTE_ERROR_CODES,
        ...FRAMEWORK_ERROR_CODES,
        ...HOUSE_CREATE_ERROR_CODES,
        ...HOUSE_RENAME_ERROR_CODES,
        ...LEAGUE_VOTE_HEGEMON_ERROR_CODES,
        ...MARKET_CANCEL_ORDER_ERROR_CODES,
        ...MARKET_PLACE_ORDER_ERROR_CODES,
        ...MODERATION_APPEAL_ERROR_CODES,
        ...PROPERTY_OFFER_ERROR_CODES,
        ...SITE_ACQUIRE_ERROR_CODES,
        ...SITE_COLLECT_ERROR_CODES,
        ...SITE_RESTART_ERROR_CODES,
        ...SITE_SET_RECIPE_ERROR_CODES,
        ...SHIP_ACQUIRE_ERROR_CODES,
        ...STEWARD_DISMISS_ERROR_CODES,
        ...STEWARD_HIRE_ERROR_CODES,
        ...STEWARD_SET_RULES_ERROR_CODES,
        ...STEWARD_SUBMIT_INSTRUCTION_ERROR_CODES,
        ...TEMPLE_CONSULT_ORACLE_ERROR_CODES,
        ...TEMPLE_INVOKE_GRACE_ERROR_CODES,
        ...TEMPLE_MAKE_OFFERING_ERROR_CODES,
        ...VOYAGE_DEPART_ERROR_CODES,
      ].map((code) => `errors.${code}`),
      ...BLAZON_SHAPES.map((value) => `blazon.shape.${value}`),
      ...BLAZON_TINCTURES.map((value) => `blazon.tincture.${value}`),
      ...BLAZON_EMBLEMS.map((value) => `blazon.emblem.${value}`),
    ];
    expect(keys(fr)).toEqual(expect.arrayContaining(expected));
  });

  it('chaque refus de bank.found est traduit, sous la fondation ou parmi les erreurs communes (#1102)', () => {
    // Les erreurs de la fondation d'une banque se lisent d'abord sous `banks.found.errors`, puis sous `errors`
    // (`useCommandRun`), en français comme en anglais.
    for (const locale of [fr, en]) {
      const known = new Set(keys(locale));
      const missing = BANK_FOUND_ERROR_CODES.filter(
        (code) => !known.has(`banks.found.errors.${code}`) && !known.has(`errors.${code}`),
      );
      expect(missing).toEqual([]);
    }
  });

  it('chaque refus de la boutique est traduit, sous la boutique ou parmi les erreurs communes (#1317)', () => {
    for (const locale of [fr, en]) {
      const known = new Set(keys(locale));
      const missing = [
        ...SHOP_CHECKOUT_ERROR_CODES,
        ...SHOP_CANCEL_SUBSCRIPTION_ERROR_CODES,
      ].filter((code) => !known.has(`shop.errors.${code}`) && !known.has(`errors.${code}`));
      expect(missing).toEqual([]);
    }
  });

  it('chaque bien, recette, dieu et cité de la configuration initiale a un nom', () => {
    const config = INITIAL_CONFIG as GameConfig;
    const expected = [
      ...config.goods.map((good) => `goods.${good.id}`),
      ...config.recipes.map((recipe) => `recipes.${recipe.id}`),
      ...config.npcClasses.map((npcClass) => `npcClasses.${npcClass.id}`),
      ...config.gods.map((god) => `gods.${god.id}`),
      ...config.cities.map((city) => `cities.${city.id}`),
      ...SITE_TYPES.map((type) => `siteTypes.${type}`),
      ...config.moderation.reportReasons.map((reason) => `reports.reasons.${reason}`),
    ];
    expect(keys(fr)).toEqual(expect.arrayContaining(expected));
  });

  it('les biens nommés sont exactement ceux de la configuration : l’agora ne propose rien d’autre', () => {
    const config = INITIAL_CONFIG as GameConfig;
    expect(Object.keys(fr.goods).sort()).toEqual(config.goods.map((good) => good.id).sort());
  });
});

describe('detectLanguage', () => {
  it('suit la préférence du navigateur, français par défaut', () => {
    expect(detectLanguage(['en-GB', 'fr'])).toBe('en');
    expect(detectLanguage(['fr-CA'])).toBe('fr');
    expect(detectLanguage(['de-DE', 'en'])).toBe('en');
    expect(detectLanguage(['el'])).toBe('fr');
    expect(detectLanguage([])).toBe('fr');
  });
});
