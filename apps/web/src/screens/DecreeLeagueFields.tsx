import { Field } from '@oikos/ui';
import { useTranslation } from 'react-i18next';
import { useRows } from '../data';
import { parseOpenLeagues } from '../decree-leagues';

/** Choix en carte : la case cochée la met en avant (comme les modèles du formulaire de décret). */
const CHOICE =
  'flex cursor-pointer gap-3 rounded-xl border border-border-subtle p-3 transition-colors duration-(--motion-fast) hover:bg-muted has-[:checked]:border-primary has-[:checked]:bg-primary-subtle';

/** Lecture des ligues en activité du monde, pour le décret qui demande à entrer dans l'une d'elles (6.5). */
export function useLeagueChoices() {
  const rows = useRows<unknown>('leagues', 'id, name, dissolved_at', 'name');
  const leagues = rows.rows === null ? null : parseOpenLeagues(rows.rows);
  return {
    leagues: leagues ?? [],
    failed: rows.failed || (rows.rows !== null && leagues === null),
    reload: () => rows.reload(),
  };
}
export type LeagueChoices = ReturnType<typeof useLeagueChoices>;

/** Paramètres d'un décret de ligue : un nom, une ligue à choisir, ou rien (6.5). */
export function DecreeLeagueFields(props: {
  model: 'league_found' | 'league_join' | 'league_leave';
  choices: LeagueChoices;
  value: Record<string, string>;
  onChange: (name: string, value: string) => void;
  nameError: string | undefined;
}) {
  const { t } = useTranslation();
  const { model, choices, value } = props;
  if (model === 'league_found')
    return (
      <Field
        label={t('decreeForm.leagueName')}
        hint={t('decreeForm.leagueNameHint')}
        error={props.nameError}
        value={value['name'] ?? ''}
        onChange={(event) => props.onChange('name', event.target.value)}
      />
    );
  if (model === 'league_leave')
    return <p className="text-sm text-muted-foreground">{t('decreeForm.leaveHint')}</p>;
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1 font-medium">{t('decreeForm.pickLeague')}</legend>
      {choices.leagues.length === 0 && (
        <p className="text-sm text-muted-foreground">{t('decreeForm.noLeague')}</p>
      )}
      {choices.leagues.map((league) => (
        <label key={league.id} className={`${CHOICE} min-h-11 items-center`}>
          <input
            className="size-5 accent-primary"
            type="radio"
            name="decree-league"
            checked={value['league'] === league.id}
            onChange={() => props.onChange('league', league.id)}
          />
          {league.name}
        </label>
      ))}
    </fieldset>
  );
}
