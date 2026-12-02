import { CONFLICT_KINDS, type ConflictKind } from '@oikos/contracts';
import { useTranslation } from 'react-i18next';
import { useRows } from '../data';
import { CONFLICT_COLUMNS, parseConflicts, parseConflictSides, type Conflict } from '../conflicts';
import { useHouse } from '../house';
import type { LeagueChoices } from './DecreeLeagueFields';

const CHOICE =
  'flex cursor-pointer gap-3 rounded-xl border border-border-subtle p-3 transition-colors duration-(--motion-fast) hover:bg-muted has-[:checked]:border-primary has-[:checked]:bg-primary-subtle';
const BPS = 10_000;

/** Conflits en cours où la cité est dans un camp (vues `conflict_sides` puis `conflicts`), pour le décret de paix (6.5). */
export function useOwnConflicts() {
  const house = useHouse();
  const sideRows = useRows<unknown>('conflict_sides', 'conflict_id, city_id, side', 'conflict_id', {
    city_id: house.cityId,
  });
  const sides = sideRows.rows === null ? null : parseConflictSides(sideRows.rows);
  const ids = sides?.map((side) => side.conflictId) ?? null;
  const conflictRows = useRows<unknown>(
    'conflicts',
    CONFLICT_COLUMNS,
    'start_day',
    ids && ids.length > 0 ? { id: ids } : null,
  );
  const conflicts = conflictRows.rows === null ? null : parseConflicts(conflictRows.rows);
  return {
    conflicts: (conflicts ?? []).filter((conflict) => conflict.endedAt === null),
    failed:
      sideRows.failed ||
      conflictRows.failed ||
      (sideRows.rows !== null && !sides) ||
      (conflictRows.rows !== null && !conflicts),
    reload: () => Promise.all([sideRows.reload(), conflictRows.reload()]),
  };
}

/** Termes de la ligne d'un conflit (genre, cité qui déclare, cible) : cités et ligues nommées, ou leur identifiant. */
export function conflictLineParams(
  conflict: Conflict | undefined,
  t: (key: string) => string,
  cityNames: Readonly<Record<string, string>>,
  leagues: readonly { id: string; name: string }[],
) {
  const city = (id: string) => cityNames[id] ?? id;
  return {
    kind: conflict ? t(`conflicts.kinds.${conflict.kind}`) : '',
    declarer: conflict ? city(conflict.declaringCityId) : '',
    target: conflict?.targetCityId
      ? city(conflict.targetCityId)
      : (leagues.find((l) => l.id === conflict?.targetLeagueId)?.name ?? ''),
  };
}

/** Paramètres saisis d'un décret de conflit (champs `kind`, `target` et `conflict`), avant le jugement des schémas. */
export function conflictParams(model: string, fields: Record<string, string | undefined>): unknown {
  if (model === 'conflict_peace') return { conflictId: fields['conflict'] ?? '' };
  const [type, id] = (fields['target'] ?? '').split(':');
  return {
    kind: fields['kind'] ?? '',
    ...(type === 'league' ? { targetLeagueId: id } : { targetCityId: id }),
  };
}

/** Paramètres d'un décret de conflit : genre et cible d'une déclaration, ou le conflit où faire la paix (6.5). */
export function DecreeConflictFields(props: {
  model: 'conflict_declare' | 'conflict_peace';
  kinds: readonly ConflictKind[];
  rules: { days: number; embargoSurchargeBps: number; privateeringDelayBps: number } | undefined;
  leagues: LeagueChoices;
  conflicts: Conflict[];
  value: Record<string, string>;
  onChange: (name: string, value: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const house = useHouse();
  const percent = new Intl.NumberFormat(i18n.language, {
    style: 'percent',
    maximumFractionDigits: 2,
  });
  const city = (id: string | null) => (id ? (house.cityNames[id] ?? id) : '');
  const group = (
    legend: string,
    name: string,
    options: { id: string; label: string }[],
    empty?: string,
  ) => (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1 font-medium">{legend}</legend>
      {options.length === 0 && empty && <p className="text-sm text-muted-foreground">{empty}</p>}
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
  if (props.model === 'conflict_peace')
    return group(
      t('decreeForm.pick.conflict_peace'),
      'conflict',
      props.conflicts.map((c) => ({
        id: c.id,
        label: t(
          'decreeForm.conflictLine',
          conflictLineParams(c, t, house.cityNames, props.leagues.leagues),
        ),
      })),
      t('decreeForm.noChoice.conflict_peace'),
    );
  const targets = [
    ...Object.keys(house.cityNames)
      .filter((id) => id !== house.cityId)
      .map((id) => ({ id: `city:${id}`, label: t('decreeForm.targetCity', { city: city(id) }) })),
    ...props.leagues.leagues
      .filter((l) => l.id !== props.leagues.own)
      .map((l) => ({
        id: `league:${l.id}`,
        label: t('decreeForm.targetLeague', { league: l.name }),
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
