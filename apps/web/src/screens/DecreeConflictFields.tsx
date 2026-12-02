import { CONFLICT_KINDS, type ConflictKind } from '@oikos/contracts';
import { useTranslation } from 'react-i18next';
import { useHouse } from '../house';
import type { LeagueChoices } from './DecreeLeagueFields';

const CHOICE =
  'flex cursor-pointer gap-3 rounded-xl border border-border-subtle p-3 transition-colors duration-(--motion-fast) hover:bg-muted has-[:checked]:border-primary has-[:checked]:bg-primary-subtle';
const BPS = 10_000;

/** Paramètres saisis d'une déclaration de conflit (champs `kind` et `target`), avant le jugement des schémas. */
export function conflictParams(fields: Record<string, string | undefined>): unknown {
  const [type, id] = (fields['target'] ?? '').split(':');
  return {
    kind: fields['kind'] ?? '',
    ...(type === 'league' ? { targetLeagueId: id } : { targetCityId: id }),
  };
}

/** Paramètres d'une déclaration de conflit : son genre parmi ceux que la configuration ouvre, sa cité ou sa ligue visée (6.5). */
export function DecreeConflictFields(props: {
  kinds: readonly ConflictKind[];
  rules: { days: number; embargoSurchargeBps: number; privateeringDelayBps: number } | undefined;
  leagues: LeagueChoices;
  value: Record<string, string>;
  onChange: (name: string, value: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const house = useHouse();
  const percent = new Intl.NumberFormat(i18n.language, {
    style: 'percent',
    maximumFractionDigits: 2,
  });
  const group = (legend: string, name: string, options: { id: string; label: string }[]) => (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1 font-medium">{legend}</legend>
      {options.map((option) => (
        <label key={option.id} className={`${CHOICE} min-h-11 items-center`}>
          <input
            className="size-5 accent-primary"
            type="radio"
            name={`decree-${name}`}
            checked={props.value[name] === option.id}
            onChange={() => props.onChange(name, option.id)}
          />
          {option.label}
        </label>
      ))}
    </fieldset>
  );
  const targets = [
    ...Object.entries(house.cityNames)
      .filter(([id]) => id !== house.cityId)
      .map(([id, city]) => ({ id: `city:${id}`, label: t('decreeForm.targetCity', { city }) })),
    ...props.leagues.leagues
      .filter((league) => league.id !== props.leagues.own)
      .map((league) => ({
        id: `league:${league.id}`,
        label: t('decreeForm.targetLeague', { league: league.name }),
      })),
  ];
  return (
    <div className="flex flex-col gap-4">
      {group(
        t('decreeForm.pick.conflict_kind'),
        'kind',
        CONFLICT_KINDS.filter((kind) => props.kinds.includes(kind)).map((kind) => ({
          id: kind,
          label: t(`conflicts.kinds.${kind}`),
        })),
      )}
      {group(t('decreeForm.pick.conflict_target'), 'target', targets)}
      {props.rules && (
        <p className="text-sm text-muted-foreground">
          {t('decreeForm.declareRules', {
            count: props.rules.days,
            embargo: percent.format(props.rules.embargoSurchargeBps / BPS),
            delay: percent.format(props.rules.privateeringDelayBps / BPS),
          })}
        </p>
      )}
    </div>
  );
}
