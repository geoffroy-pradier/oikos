import { gameDayAt } from '@oikos/sim';
import { Anchor, Ban, Card, EmptyState, Hourglass, Ship, Swords } from '@oikos/ui';
import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import {
  campsOf,
  CONFLICT_COLUMNS,
  daysLeft,
  parseConflicts,
  parseConflictSides,
  parseContributions,
  parseResolutions,
  type Conflict,
} from '../conflicts';
import { useClockRules, useRows } from '../data';
import { useGameTime } from '../game-time';
import { useHouse } from '../house';
import { useMoney } from '../money';
import { LoadProblem, Loading } from './LoadProblem';
import { PANEL_TITLE } from './city-section';

const KIND_ICONS = { embargo: Anchor, blockade: Ban, privateering: Ship };
/** Conflits finis montrés sous les conflits en cours : un choix d'affichage, la saison (6.5) s'arrête là. */
const FINISHED_SHOWN = 5;
const BPS = 10_000;

/**
 * Conflits du monde (6.5, #741 et #742) : le genre, les deux camps, l'effet (droit de port majoré, routes fermées ou
 * trajets allongés), les jours restants et ce que la maison y a apporté (`my_conflict_contributions`). Ceux où la cité de
 * la maison est dans un camp passent d'abord. Le score d'un camp n'est public qu'à la résolution (`conflict_resolutions`) :
 * les comptes d'une maison restent à elle (4.1). Lecture seule : un conflit se déclare par décret de l'assemblée.
 */
export function CityConflicts() {
  const { t, i18n } = useTranslation();
  const house = useHouse();
  const money = useMoney();
  const title = useRef<HTMLHeadingElement>(null);
  const percent = new Intl.NumberFormat(i18n.language, {
    style: 'percent',
    maximumFractionDigits: 2,
  });
  const number = new Intl.NumberFormat(i18n.language);
  const conflictRows = useRows<unknown>('conflicts', CONFLICT_COLUMNS, 'start_day');
  const sideRows = useRows<unknown>('conflict_sides', 'conflict_id, city_id, side', 'conflict_id');
  const leagueRows = useRows<unknown>('leagues', 'id, name', 'id');
  const contributionRows = useRows<unknown>(
    'my_conflict_contributions',
    'conflict_id, value_oboles',
    'conflict_id',
  );
  const resolutionRows = useRows<unknown>(
    'conflict_resolutions',
    'conflict_id, declarer_score, target_score, winner_side, tribute_oboles',
    'conflict_id',
  );
  const reads = [conflictRows, sideRows, leagueRows, contributionRows, resolutionRows];
  const conflicts = conflictRows.rows === null ? null : parseConflicts(conflictRows.rows);
  const sides = sideRows.rows === null ? null : parseConflictSides(sideRows.rows);
  const given = contributionRows.rows === null ? null : parseContributions(contributionRows.rows);
  const resolutions = resolutionRows.rows === null ? null : parseResolutions(resolutionRows.rows);
  const names = new Map(
    ((leagueRows.rows ?? []) as { id: string; name: string }[]).map((league) => [
      league.id,
      league.name,
    ]),
  );
  const clock = useClockRules().rules?.clock;
  const now = useGameTime();
  const today = clock ? gameDayAt(now, clock) : null;
  const loading = reads.some((read) => read.rows === null && !read.failed);
  const failed =
    reads.some((read) => read.failed) ||
    (!loading && (!conflicts || !sides || !given || !resolutions));
  const camps = campsOf(sides ?? []);
  const mine = (id: string) =>
    [...(camps.get(id)?.declarer ?? []), ...(camps.get(id)?.target ?? [])].includes(house.cityId);
  const ongoing = (conflicts ?? [])
    .filter((conflict) => conflict.endedAt === null)
    .sort((a, b) => Number(mine(b.id)) - Number(mine(a.id)));
  const finished = (conflicts ?? [])
    .filter((conflict) => conflict.endedAt !== null)
    .sort((a, b) => (b.endedAt ?? 0) - (a.endedAt ?? 0))
    .slice(0, FINISHED_SHOWN);
  const city = (id: string) => house.cityNames[id] ?? id;
  const list = (ids: readonly string[]) => new Intl.ListFormat(i18n.language).format(ids.map(city));
  // Le nom d'une ligue que la vue ne rend pas (dissoute, d'un autre monde) ne laisse pas de parenthèses vides.
  const league = (id: string | null) => {
    const name = id ? names.get(id) : undefined;
    return name ? ` (${name})` : '';
  };

  const card = (conflict: Conflict) => {
    const camp = camps.get(conflict.id) ?? { declarer: [], target: [] };
    const Icon = KIND_ICONS[conflict.kind];
    // Sans saut de niveau : h2 de la pastille, h3 des conflits en cours et du titre des finis, h4 des cartes finies.
    const Heading = conflict.endedAt === null ? 'h3' : 'h4';
    const left = today === null || conflict.endedAt !== null ? null : daysLeft(conflict, today);
    const resolution = resolutions?.get(conflict.id);
    const gave = given?.get(conflict.id) ?? 0;
    return (
      <li key={conflict.id}>
        <Card className="flex h-full flex-col gap-2">
          <Heading className="flex items-center gap-2 font-semibold [&_svg]:size-5 [&_svg]:text-accent">
            <Icon aria-hidden="true" />
            {t(`conflicts.kinds.${conflict.kind}`)}
          </Heading>
          {mine(conflict.id) && (
            <p className="text-sm font-medium text-primary">{t('conflicts.yours')}</p>
          )}
          <dl className="grid gap-1 text-sm">
            <div>
              <dt className="inline text-muted-foreground">{t('conflicts.declarer')}</dt>{' '}
              <dd className="inline">
                {list(camp.declarer)}
                {league(conflict.declaringLeagueId)}
              </dd>
            </div>
            <div>
              <dt className="inline text-muted-foreground">{t('conflicts.target')}</dt>{' '}
              <dd className="inline">
                {list(camp.target)}
                {league(conflict.targetLeagueId)}
              </dd>
            </div>
          </dl>
          <p className="text-sm">
            {t(`conflicts.effects.${conflict.kind}`, {
              rate: percent.format(conflict.effectBps / BPS),
            })}
          </p>
          {left !== null && (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Hourglass aria-hidden="true" className="size-4 shrink-0" />
              {t('conflicts.left', { count: left })}
            </p>
          )}
          {conflict.outcome && (
            <p className="text-sm font-medium">{t(`conflicts.outcomes.${conflict.outcome}`)}</p>
          )}
          {resolution && (
            <p className="text-sm tabular-nums">
              {t('conflicts.scores', {
                declarer: number.format(resolution.declarerScore),
                target: number.format(resolution.targetScore),
                winner: resolution.winnerSide
                  ? t(`conflicts.winner.${resolution.winnerSide}`)
                  : t('conflicts.winner.none'),
                tribute: money(resolution.tributeOboles),
              })}
            </p>
          )}
          <p className="text-sm text-muted-foreground">
            {gave > 0 ? t('conflicts.gave', { amount: money(gave) }) : t('conflicts.gaveNothing')}
          </p>
        </Card>
      </li>
    );
  };

  return (
    <section className="flex flex-col gap-4">
      <h2
        ref={title}
        tabIndex={-1}
        className={`${PANEL_TITLE} flex items-center gap-2 text-lg font-semibold [&_svg]:size-5 [&_svg]:text-accent`}
      >
        <Swords aria-hidden="true" />
        {t('conflicts.title')}
      </h2>
      {loading && <Loading />}
      {failed && (
        <LoadProblem
          heading={title}
          onRetry={() => Promise.all(reads.map((read) => read.reload()))}
        />
      )}
      {!failed && conflicts && ongoing.length === 0 && (
        <EmptyState compact illustration="noEvent" title={t('conflicts.none')} />
      )}
      {!failed && sides && (
        <>
          <ul className="grid gap-3 lg:grid-cols-2">{ongoing.map(card)}</ul>
          <p className="text-sm text-muted-foreground">{t('conflicts.scoresHidden')}</p>
          {finished.length > 0 && (
            <>
              <h3 className="text-base font-semibold">{t('conflicts.finished')}</h3>
              <ul className="grid gap-3 lg:grid-cols-2">{finished.map(card)}</ul>
            </>
          )}
        </>
      )}
    </section>
  );
}
