import { gameDayAt, olympiadGameDays, olympiadOfGameDay } from '@oikos/sim';
import { Card, Info } from '@oikos/ui';
import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useClockRules, useRows } from '../data';
import { parseGamesRules, parseStandings } from '../games';
import { useGameTime } from '../game-time';
import { useHouse } from '../house';
import { LoadProblem, Loading } from './LoadProblem';

/**
 * Olympiade en cours (6.6, #749) : son numéro, les jours qui restent et chaque épreuve ouverte, avec le rang
 * provisoire de la maison (`my_games_standing`, sans score). Les règles viennent de `games_rules` ; sans section
 * `games` dans la configuration, la carte ne s'affiche pas. Le classement est calculé à la lecture, sur les jours
 * écoulés : il le dit, et le premier jour de l'Olympiade rien n'est encore classé.
 */
export function CityGamesCurrent() {
  const { t, i18n } = useTranslation();
  const house = useHouse();
  const now = useGameTime();
  const clock = useClockRules();
  const title = useRef<HTMLHeadingElement>(null);
  const rulesRead = useRows<unknown>('games_rules', 'olympiad_days, events', 'olympiad_days');
  const standingRead = useRows<unknown>('my_games_standing', 'event, rank, competitors', 'event', {
    house_id: house.id,
  });
  const rules = rulesRead.rows === null ? undefined : parseGamesRules(rulesRead.rows);
  const standings = standingRead.rows === null ? undefined : parseStandings(standingRead.rows);
  const failed =
    rulesRead.failed || standingRead.failed || rules === null || standings === null || clock.failed;
  const today = dayOf(now, clock.rules?.clock);
  // Aucune section `games` dans la configuration : pas d'Olympiade à montrer.
  if (!failed && rulesRead.rows !== null && rules === undefined) return null;
  const number = new Intl.NumberFormat(i18n.language);
  const olympiad = rules && today !== null ? olympiadOfGameDay(today, rules.olympiadDays) : null;
  const days = rules && olympiad !== null ? olympiadGameDays(olympiad, rules.olympiadDays) : null;
  const left = days && today !== null ? days.last - today + 1 : null;
  const firstDay = days !== null && today === days.first;
  return (
    <Card className="flex flex-col gap-3 sm:p-6">
      <h3 ref={title} tabIndex={-1} className="text-lg font-semibold">
        {olympiad === null
          ? t('games.current.title')
          : t('games.current.olympiad', { number: olympiad + 1 })}
      </h3>
      {failed && (
        <LoadProblem
          heading={title}
          onRetry={() => Promise.all([rulesRead.reload(), standingRead.reload()])}
        />
      )}
      {!failed && (rules === undefined || standings === undefined || left === null) && <Loading />}
      {!failed && rules && standings && left !== null && (
        <>
          <p className="text-sm text-muted-foreground">
            {t('games.current.left', { count: left, number: number.format(left) })}
          </p>
          <p className="flex items-start gap-2 rounded-lg bg-muted p-3 text-sm text-muted-foreground">
            <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            {t(firstDay ? 'games.current.firstDay' : 'games.current.provisional')}
          </p>
          <ul className="flex flex-col divide-y divide-border-subtle">
            {rules.events.map((event) => {
              const standing = standings.get(event);
              return (
                <li
                  key={event}
                  className="flex flex-wrap items-baseline justify-between gap-x-3 py-2"
                >
                  <span className="font-medium">
                    {t(`games.events.${event}`, { defaultValue: event })}
                  </span>
                  <span className="text-sm tabular-nums">
                    {standing?.rank && !firstDay
                      ? t('games.current.rank', {
                          rank: standing.rank,
                          competitors: standing.competitors,
                        })
                      : t('games.current.unranked')}
                  </span>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </Card>
  );
}

/** Jour de jeu en cours, si l'horloge du monde est connue et que le navigateur sait lire son fuseau. */
function dayOf(now: Date, clock: Parameters<typeof gameDayAt>[1] | null | undefined) {
  if (!clock) return null;
  try {
    return gameDayAt(now, clock);
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }
}
