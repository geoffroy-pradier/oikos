import { Field } from '@oikos/ui';
import { useTranslation } from 'react-i18next';
import { useRows } from '../data';
import { activeMembers, parseLeagueMembers } from '../leagues';
import { ownLeagueId, parseJoinRequests, parseOpenLeagues } from '../decree-leagues';
import { useHouse } from '../house';

/** Choix en carte : la case cochée la met en avant (comme les modèles du formulaire de décret). */
const CHOICE =
  'flex cursor-pointer gap-3 rounded-xl border border-border-subtle p-3 transition-colors duration-(--motion-fast) hover:bg-muted has-[:checked]:border-primary has-[:checked]:bg-primary-subtle';

/** Lectures des décrets de ligue (6.5) : ligues en activité, ligue de la cité, demandes d'entrée à sa ligue. */
export function useLeagueChoices() {
  const house = useHouse();
  const rows = useRows<unknown>('leagues', 'id, name, dissolved_at', 'name');
  const memberRows = useRows<unknown>(
    'league_members',
    'league_id, city_id, joined_at, left_at',
    'joined_at',
    { city_id: house.cityId },
  );
  const own = memberRows.rows === null ? null : ownLeagueId(memberRows.rows);
  const leagueMemberRows = useRows<unknown>(
    'league_members',
    'league_id, city_id, joined_at, left_at',
    'joined_at',
    own ? { league_id: own } : null,
  );
  const requestRows = useRows<unknown>(
    'decrees',
    'id, city_id, params, proposed_at',
    'proposed_at',
    {
      model: 'league_join',
      status: 'applied',
    },
  );
  const leagues = rows.rows === null ? null : parseOpenLeagues(rows.rows);
  const members = parseLeagueMembers(leagueMemberRows.rows ?? []);
  const present = new Set(activeMembers(members ?? []).map((member) => member.cityId));
  const requests =
    requestRows.rows === null || !own
      ? []
      : parseJoinRequests(requestRows.rows, own, house.cityId, present);
  const reads = [rows, memberRows, leagueMemberRows, requestRows];
  const unreadable = leagues === null || own === null || requests === null || members === null;
  return {
    leagues: leagues ?? [],
    own: own ?? undefined,
    requests: requests ?? [],
    failed:
      reads.some((read) => read.failed) ||
      (reads.every((read) => read.rows !== null) && unreadable),
    reload: () => Promise.all(reads.map((read) => read.reload())),
  };
}
export type LeagueChoices = ReturnType<typeof useLeagueChoices>;

/** Paramètres d'un décret de ligue : un nom, une ligue à choisir, ou rien (6.5). */
export function DecreeLeagueFields(props: {
  model: 'league_found' | 'league_join' | 'league_admit' | 'league_leave' | 'league_contribution';
  choices: LeagueChoices;
  value: Record<string, string>;
  onChange: (name: string, value: string) => void;
  nameError: string | undefined;
}) {
  const { t } = useTranslation();
  const house = useHouse();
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
  if (model === 'league_leave' || model === 'league_contribution')
    return (
      <p className="text-sm text-muted-foreground">
        {t(model === 'league_leave' ? 'decreeForm.leaveHint' : 'decreeForm.contributionHint', {
          league: choices.leagues.find((league) => league.id === choices.own)?.name ?? '',
        })}
      </p>
    );
  const options =
    model === 'league_join'
      ? choices.leagues.map((league) => ({ id: league.id, label: league.name }))
      : choices.requests.map((request) => ({
          id: request.id,
          label: t('decreeForm.request', {
            city: house.cityNames[request.cityId] ?? request.cityId,
          }),
        }));
  const field = model === 'league_join' ? 'league' : 'request';
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1 font-medium">{t(`decreeForm.pick.${model}`)}</legend>
      {options.length === 0 && (
        <p className="text-sm text-muted-foreground">{t(`decreeForm.noChoice.${model}`)}</p>
      )}
      {options.map((option) => (
        <label key={option.id} className={`${CHOICE} min-h-11 items-center`}>
          <input
            className="size-5 accent-primary"
            type="radio"
            name={`decree-${model}`}
            checked={value[field] === option.id}
            onChange={() => props.onChange(field, option.id)}
          />
          {option.label}
        </label>
      ))}
    </fieldset>
  );
}
