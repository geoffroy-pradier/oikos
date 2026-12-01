import { LanguageSelect as HeaderLanguageSelect, Select } from '@oikos/ui';
import { useTranslation } from 'react-i18next';
import { chooseLanguage } from './account-locale';
import { LANGUAGES, type Language } from './i18n';

/**
 * Choix de la langue, mémorisé : avant la maison dans l'en-tête, le sélecteur partagé avec Olympe (`@oikos/ui`) ;
 * dans les Réglages (`field`), en champ libellé. Session ouverte (`accessToken`), il part aussi au compte (#756).
 */
export function LanguageSelect({
  field = false,
  accessToken,
}: {
  field?: boolean;
  accessToken?: string | undefined;
}) {
  const { t, i18n } = useTranslation();
  const choose = (language: string) => void chooseLanguage(language as Language, accessToken, i18n);
  if (!field) {
    return (
      <HeaderLanguageSelect
        languages={LANGUAGES}
        value={i18n.language}
        onChange={choose}
        label={t('app.language')}
        nameOf={(language) => t(`languages.${language}`)}
      />
    );
  }
  return (
    <Select
      label={t('app.language')}
      value={i18n.language}
      onChange={(event) => choose(event.target.value)}
    >
      {LANGUAGES.map((language) => (
        <option key={language} value={language} lang={language}>
          {t(`languages.${language}`)}
        </option>
      ))}
    </Select>
  );
}
