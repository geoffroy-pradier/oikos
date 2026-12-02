import { gameDayDate } from '@oikos/sim';
import { Card, EmptyState, Info, Trophy } from '@oikos/ui';
import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { parseGamesResults, parseHouseNames, rankedHouseIds, type GamesRank } from '../games';
import { useRows } from '../data';
import { useHouse } from '../house';
import { useMoney } from '../money';
import { CityGamesCurrent } from './CityGamesCurrent';
import { HouseLink } from './HouseLink';
import { LoadProblem, Loading } from './LoadProblem';
import { PANEL_TITLE } from './city-section';

/**
 * Rangs lus, les plus récents d'abord : un choix d'affichage. Si la lecture atteint cette borne, elle a pu couper
 * l'Olympiade la plus ancienne en son milieu : celle-ci n'est pas montrée, et l'écran le dit.
 */
const SHOWN_ROWS = 120;

/**
 * Palmarès des Jeux de l'Olympiade (6.6, #749), lu dans `games_results` : pour chaque Olympiade conclue et
 * chaque épreuve, la maison ou la cité classée à chaque rang, avec sa récompense. Jamais de score : il ne sort
 * pas de la base. Lecture seule.
 */
export function CityGames() {
  const { t, i18n } = useTranslation();
  const house = useHouse();
  const money = useMoney();
  const title = useRef<HTMLHeadingElement>(null);
  const read = useRows<unknown>(
    'games_results',
    'olympiad, first_day, last_day, event, rank, house_id, city_id, reward',
    'olympiad',
    {},
    { limit: SHOWN_ROWS },
  );
  const parsed = read.rows === null ? null : parseGamesResults(read.rows);
  const truncated = read.rows !== null && read.rows.length >= SHOWN_ROWS;
  // Parsées de la plus récente à la plus ancienne : la dernière est la possiblement coupée.
  const olympiads = parsed && truncated ? parsed.slice(0, -1) : parsed;
  const ids = olympiads ? rankedHouseIds(olympiads) : null;
  const names = useRows<unknown>('houses', 'id, name', 'id', ids?.length ? { id: ids } : null);
  const houseNames = names.rows === null ? null : parseHouseNames(names.rows);
  const failed =
    read.failed ||
    names.failed ||
    (read.rows !== null && olympiads === null) ||
    (names.rows !== null && houseNames === null);
  const dates = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'long', timeZone: 'UTC' });
  const who = (rank: GamesRank) => {
    if (rank.cityId) return house.cityNames[rank.cityId] ?? t('games.unknownCity');
    const name = rank.houseId ? houseNames?.get(rank.houseId) : undefined;
    return name && rank.houseId ? (
      <HouseLink houseId={rank.houseId}>{name}</HouseLink>
    ) : (
      t('games.unknownHouse')
    );
  };
  const loadingNames = ids !== null && ids.length > 0 && names.rows === null && !names.failed;

  return (
    <section className="flex flex-col gap-4">
      <h2
        ref={title}
        tabIndex={-1}
        className={`${PANEL_TITLE} flex items-center gap-2 text-lg font-semibold [&_svg]:size-5 [&_svg]:text-accent`}
      >
        <Trophy aria-hidden="true" />
        {t('games.title')}
      </h2>
      <CityGamesCurrent />
      {((read.rows === null && !read.failed) || loadingNames) && !failed && <Loading />}
      {failed && (
        <LoadProblem heading={title} onRetry={() => Promise.all([read.reload(), names.reload()])} />
      )}
      {olympiads?.length === 0 && !truncated && (
        <EmptyState illustration="noEvent" title={t('games.none')} />
      )}
      {olympiads && !failed && !loadingNames && (
        <div className="flex flex-col gap-4">
          {olympiads.map((olympiad) => (
            <Card key={olympiad.olympiad} className="flex flex-col gap-3 sm:p-6">
              <h3 className="text-lg font-semibold">
                {t('games.olympiad', { number: olympiad.olympiad + 1 })}
              </h3>
              <p className="text-sm text-muted-foreground">
                {t('games.period', {
                  from: dates.format(gameDayDate(olympiad.firstDay)),
                  to: dates.format(gameDayDate(olympiad.lastDay)),
                })}
              </p>
              {olympiad.events.map((event) => (
                <div key={event.event} className="flex flex-col gap-1">
                  <h4 className="eyebrow">
                    {t(`games.events.${event.event}`, { defaultValue: event.event })}
                  </h4>
                  <ol className="flex flex-col divide-y divide-border-subtle">
                    {event.ranks.map((rank) => (
                      <li
                        key={rank.rank}
                        className="flex flex-wrap items-baseline justify-between gap-x-3 py-2"
                      >
                        <span className="min-w-0">
                          <span className="font-semibold tabular-nums">
                            {t('games.rank', { rank: rank.rank })}
                          </span>{' '}
                          {who(rank)}
                        </span>
                        {rank.reward > 0 && (
                          <span className="text-sm text-muted-foreground">
                            {t('games.reward', { amount: money(rank.reward) })}
                          </span>
                        )}
                      </li>
                    ))}
                  </ol>
                </div>
              ))}
            </Card>
          ))}
        </div>
      )}
      {olympiads && !failed && !loadingNames && truncated && (
        <p className="flex items-start gap-2 rounded-lg bg-muted p-3 text-sm text-muted-foreground">
          <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          {t('games.older')}
        </p>
      )}
    </section>
  );
}
