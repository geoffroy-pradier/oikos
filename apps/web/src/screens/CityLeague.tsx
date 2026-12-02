import { Anchor, Card, Coins, Crown, EmptyState, Handshake, StatCard } from '@oikos/ui';
import { useRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useRows } from '../data';
import { useHouse } from '../house';
import {
  activeMembers,
  parseLeague,
  parseLeagueBalance,
  parseLeagueDiscount,
  parseLeagueMembers,
} from '../leagues';
import { useMoney } from '../money';
import { LoadProblem, Loading } from './LoadProblem';
import { LeagueElection } from './LeagueElection';
import { PANEL_TITLE } from './city-section';

const BPS = 10_000;
const MEMBER_COLUMNS = 'league_id, city_id, joined_at, left_at';

/**
 * Ligue de la cité (6.5, #737 et #738) : son nom, sa cité hégémon, ses membres, son trésor et le tarif préférentiel
 * du droit de port. Lecture seule : fonder, rejoindre ou quitter une ligue passe par les décrets de l'assemblée.
 */
export function CityLeague() {
  const { t } = useTranslation();
  const house = useHouse();
  const title = useRef<HTMLHeadingElement>(null);
  const mine = useRows<unknown>('league_members', MEMBER_COLUMNS, 'joined_at', {
    city_id: house.cityId,
  });
  const members = mine.rows === null ? null : parseLeagueMembers(mine.rows);
  const membership = members?.find((member) => member.leftAt === null);
  const failed = mine.failed || (mine.rows !== null && members === null);
  return (
    <section className="flex flex-col gap-4">
      <h2
        ref={title}
        tabIndex={-1}
        className={`${PANEL_TITLE} flex items-center gap-2 text-lg font-semibold [&_svg]:size-5 [&_svg]:text-accent`}
      >
        <Handshake aria-hidden="true" />
        {t('league.title')}
      </h2>
      {mine.rows === null && !mine.failed && <Loading />}
      {failed && <LoadProblem heading={title} onRetry={() => mine.reload()} />}
      {members && !membership && (
        <EmptyState
          compact
          illustration="noEvent"
          title={t('league.none')}
          description={t('league.noneHint')}
        />
      )}
      {membership && <LeagueDetail leagueId={membership.leagueId} />}
    </section>
  );
}

function LeagueDetail({ leagueId }: { leagueId: string }) {
  const { t, i18n } = useTranslation();
  const house = useHouse();
  const money = useMoney();
  const title = useRef<HTMLHeadingElement>(null);
  const percent = new Intl.NumberFormat(i18n.language, {
    style: 'percent',
    maximumFractionDigits: 2,
  });
  const day = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeZone: 'UTC' });
  const filter = { league_id: leagueId };
  const leagueRows = useRows<unknown>('leagues', 'id, name, hegemon_city_id', 'id', {
    id: leagueId,
  });
  const memberRows = useRows<unknown>('league_members', MEMBER_COLUMNS, 'joined_at', filter);
  const treasuryRows = useRows<unknown>(
    'league_treasury',
    'league_id, balance',
    'league_id',
    filter,
  );
  const rateRows = useRows<unknown>('city_rates', 'city_id, port_dues_discount_bps', 'city_id', {
    city_id: house.cityId,
  });
  const reads = [leagueRows, memberRows, treasuryRows, rateRows];
  const info = leagueRows.rows === null ? null : parseLeague(leagueRows.rows, leagueId);
  const everyone = memberRows.rows === null ? null : parseLeagueMembers(memberRows.rows);
  const balance =
    treasuryRows.rows === null ? null : parseLeagueBalance(treasuryRows.rows, leagueId);
  const discount = rateRows.rows === null ? null : parseLeagueDiscount(rateRows.rows, house.cityId);
  const loading = reads.some((read) => read.rows === null && !read.failed);
  const failed =
    reads.some((read) => read.failed) ||
    (!loading && [info, everyone, balance, discount].includes(null));
  const city = (id: string) => house.cityNames[id] ?? id;
  const figure = (label: string, value: string, sentence: string, icon: ReactNode) => (
    <div key={label}>
      <div aria-hidden="true" className="h-full">
        <StatCard label={label} value={value} icon={icon} className="h-full" />
      </div>
      <p className="sr-only">{sentence}</p>
    </div>
  );

  return (
    <>
      {loading && <Loading />}
      {failed && (
        <LoadProblem heading={title} onRetry={() => Promise.all(reads.map((r) => r.reload()))} />
      )}
      {info && everyone && balance !== null && discount !== null && (
        <>
          <Card className="flex flex-col gap-3">
            <h3 className="flex items-center gap-2 text-lg font-semibold [&_svg]:size-5 [&_svg]:text-accent">
              <Handshake aria-hidden="true" />
              {t('league.name', { name: info.name })}
            </h3>
            <p className="flex items-center gap-2 text-sm">
              <Crown aria-hidden="true" className="size-4 shrink-0 text-accent" />
              {t(info.hegemonCityId === house.cityId ? 'league.hegemonOwn' : 'league.hegemon', {
                city: city(info.hegemonCityId),
              })}
            </p>
            <ul
              className="flex flex-col divide-y divide-border-subtle"
              aria-label={t('league.members')}
            >
              {activeMembers(everyone).map((member) => (
                <li
                  key={member.cityId}
                  className="flex flex-wrap justify-between gap-x-3 py-2 text-sm"
                >
                  <span className="font-medium">
                    {city(member.cityId)}
                    {member.cityId === info.hegemonCityId && (
                      <span className="ml-2 text-muted-foreground">{t('league.hegemonTag')}</span>
                    )}
                  </span>
                  <span className="text-muted-foreground">
                    {t('league.since', { date: day.format(member.joinedAt) })}
                  </span>
                </li>
              ))}
            </ul>
          </Card>
          <div className="grid grid-cols-2 gap-3">
            {figure(
              t('league.figures.treasury'),
              money(balance),
              t('league.treasury', { amount: money(balance) }),
              <Coins />,
            )}
            {figure(
              t('league.figures.discount'),
              discount === 0 ? t('league.figures.noDiscount') : percent.format(discount / BPS),
              discount === 0
                ? t('league.noDiscount')
                : t('league.discount', { rate: percent.format(discount / BPS) }),
              <Anchor />,
            )}
          </div>
          <LeagueElection
            leagueId={leagueId}
            cityIds={activeMembers(everyone).map((member) => member.cityId)}
          />
        </>
      )}
    </>
  );
}
