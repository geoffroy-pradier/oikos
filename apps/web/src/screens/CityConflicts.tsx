import { Anchor, Ban, Card, EmptyState, Hourglass, Ship, Swords } from '@oikos/ui';
import { gameDayAt } from '@oikos/sim';
import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import {
  campsOf,
  CONFLICT_COLUMNS,
  daysLeft,
  parseConflicts,
  parseConflictSides,
} from '../conflicts';
import { useClockRules, useRows } from '../data';
import { useGameTime } from '../game-time';
import { useHouse } from '../house';
import { LoadProblem, Loading } from './LoadProblem';
import { PANEL_TITLE } from './city-section';

const KIND_ICONS = { embargo: Anchor, blockade: Ban, privateering: Ship };

/**
 * Conflits en cours du monde (6.5, #741) : le genre, les deux camps, l'effet (droit de port majoré, routes fermées ou
 * trajets allongés) et les jours restants. Ceux où la cité de la maison est dans un camp passent d'abord. Lecture seule :
 * un conflit se déclare et se conclut par décret de l'assemblée.
 */
export function CityConflicts() {
  const { t, i18n } = useTranslation();
  const house = useHouse();
  const title = useRef<HTMLHeadingElement>(null);
  const percent = new Intl.NumberFormat(i18n.language, {
    style: 'percent',
    maximumFractionDigits: 2,
  });
  const conflictRows = useRows<unknown>('conflicts', CONFLICT_COLUMNS, 'start_day');
  const sideRows = useRows<unknown>('conflict_sides', 'conflict_id, city_id, side', 'conflict_id');
  const leagueRows = useRows<unknown>('leagues', 'id, name', 'id');
  const reads = [conflictRows, sideRows, leagueRows];
  const conflicts = conflictRows.rows === null ? null : parseConflicts(conflictRows.rows);
  const sides = sideRows.rows === null ? null : parseConflictSides(sideRows.rows);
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
  const failed = reads.some((read) => read.failed) || (!loading && (!conflicts || !sides));
  const camps = campsOf(sides ?? []);
  const mine = (id: string) =>
    [...(camps.get(id)?.declarer ?? []), ...(camps.get(id)?.target ?? [])].includes(house.cityId);
  const ongoing = (conflicts ?? [])
    .filter((conflict) => conflict.endedAt === null)
    .sort((a, b) => Number(mine(b.id)) - Number(mine(a.id)));
  const city = (id: string) => house.cityNames[id] ?? id;
  // Le nom d'une ligue que la vue ne rend pas (dissoute, d'un autre monde) ne laisse pas de parenthèses vides.
  const league = (id: string | null) => {
    const name = id ? names.get(id) : undefined;
    return name ? ` (${name})` : '';
  };
  const list = (ids: readonly string[]) => new Intl.ListFormat(i18n.language).format(ids.map(city));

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
      {!failed && conflicts && sides && ongoing.length === 0 && (
        <EmptyState compact illustration="noEvent" title={t('conflicts.none')} />
      )}
      {!failed && sides && (
        <ul className="grid gap-3 lg:grid-cols-2">
          {ongoing.map((conflict) => {
            const camp = camps.get(conflict.id) ?? { declarer: [], target: [] };
            const Icon = KIND_ICONS[conflict.kind];
            const left = today === null ? null : daysLeft(conflict, today);
            return (
              <li key={conflict.id}>
                <Card className="flex h-full flex-col gap-2">
                  <h3 className="flex items-center gap-2 font-semibold [&_svg]:size-5 [&_svg]:text-accent">
                    <Icon aria-hidden="true" />
                    {t(`conflicts.kinds.${conflict.kind}`)}
                  </h3>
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
                      rate: percent.format(conflict.effectBps / 10_000),
                    })}
                  </p>
                  {left !== null && (
                    <p className="flex items-center gap-2 text-sm text-muted-foreground">
                      <Hourglass aria-hidden="true" className="size-4 shrink-0" />
                      {t('conflicts.left', { count: left })}
                    </p>
                  )}
                </Card>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
