import { Button, Card, Check, Vote } from '@oikos/ui';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { cityCommand } from '../api';
import { outcomeKnown } from '../pending-keys';
import { useRows } from '../data';
import { useGameTime } from '../game-time';
import { useHouse } from '../house';
import {
  hegemonPhase,
  parseCityBallots,
  parseHegemonElections,
  parseHegemonVotes,
} from '../leagues';
import { parseOffices } from '../politics';
import { noticeClass } from './CommandNotice';
import { LoadProblem } from './LoadProblem';

/** Issues qu'une élection dépouillée peut dire (6.5) : un hégémon élu, une égalité, une ligue dissoute. */
const OUTCOMES = ['elected', 'tie', 'dissolved'];

/** Élection de l'hégémon (6.5, #739) : calendrier, bulletin de l'archonte au nom de sa cité, issue et voix. */
export function LeagueElection(props: { leagueId: string; cityIds: readonly string[] }) {
  const { t, i18n } = useTranslation();
  const house = useHouse();
  const title = useRef<HTMLHeadingElement>(null);
  const day = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeZone: 'UTC' });
  const electionRows = useRows<unknown>(
    'hegemon_elections',
    'id, voting_opens_at, voting_closes_at, term_ends_at, tallied_at, outcome, hegemon_city_id',
    'term_ends_at',
    { league_id: props.leagueId },
  );
  const officeRows = useRows<unknown>(
    'offices',
    'house_id, office, ends_at, in_office',
    'starts_at',
    {
      city_id: house.cityId,
    },
  );
  const ballotRows = useRows<unknown>('my_city_hegemon_ballots', 'election_id, city_id', 'cast_at');
  const resultRows = useRows<unknown>(
    'hegemon_election_results',
    'election_id, city_id, votes',
    'election_id',
  );
  const reads = [electionRows, officeRows, ballotRows, resultRows];
  const elections = electionRows.rows === null ? null : parseHegemonElections(electionRows.rows);
  const offices = officeRows.rows === null ? null : parseOffices(officeRows.rows);
  const voted = ballotRows.rows === null ? null : parseCityBallots(ballotRows.rows, house.cityId);
  const current = elections?.find((election) => election.talliedAt === null);
  const last = elections?.find((election) => election.talliedAt !== null);
  const tally = last && resultRows.rows ? parseHegemonVotes(resultRows.rows, last.id) : null;
  const loading = reads.some((read) => read.rows === null && !read.failed);
  const failed =
    reads.some((read) => read.failed) ||
    (!loading && (!elections || !offices || !voted || (last !== undefined && !tally)));
  const archon = offices?.some(
    (o) => o.office === 'archon' && o.inOffice && o.houseId === house.id,
  );
  const now = useGameTime().getTime();
  const phase = current ? hegemonPhase(current, now) : null;
  const ballot =
    phase === 'voting' && current && voted && !voted.has(current.id) ? current.id : null;
  const city = (id: string) => house.cityNames[id] ?? id;

  const keys = useRef(new Map<string, string>());
  const noticeElement = useRef<HTMLParagraphElement>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'status' | 'alert'; text: string } | null>(null);
  useEffect(() => {
    if (notice) noticeElement.current?.focus();
  }, [notice]);
  async function vote(electionId: string, cityId: string) {
    if (busy) return;
    setBusy(true);
    setNotice(null);
    const intent = `${electionId}:${cityId}`;
    const key = keys.current.get(intent) ?? crypto.randomUUID();
    keys.current.set(intent, key);
    try {
      const input = { electionId, cityId };
      const result = await cityCommand('league.voteHegemon', input, house.accessToken, key);
      if (outcomeKnown(result)) keys.current.delete(intent);
      setNotice(
        result.ok
          ? { kind: 'status', text: t('league.done') }
          : { kind: 'alert', text: t([`errors.${result.error.code}`, 'errors.INTERNAL']) },
      );
      await Promise.all(reads.map((read) => read.reload()));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="flex flex-col gap-3">
      <h3
        ref={title}
        tabIndex={-1}
        className="flex items-center gap-2 text-lg font-semibold [&_svg]:size-5 [&_svg]:text-accent"
      >
        <Vote aria-hidden="true" />
        {t('league.election.title')}
      </h3>
      {failed && (
        <LoadProblem heading={title} onRetry={() => Promise.all(reads.map((r) => r.reload()))} />
      )}
      {!failed && elections && !current && (
        <p className="text-muted-foreground">{t('league.election.none')}</p>
      )}
      {current && phase && (
        <p>
          {t(`league.election.${phase}`, {
            opens: day.format(current.votingOpensAt),
            closes: day.format(current.votingClosesAt),
          })}
        </p>
      )}
      {current && phase === 'voting' && voted?.has(current.id) && (
        <p className="flex items-center gap-2">
          <Check aria-hidden="true" className="size-5 shrink-0 text-success" />
          {t('league.election.voted')}
        </p>
      )}
      {ballot && !archon && (
        <p className="text-sm text-muted-foreground">{t('league.election.archonOnly')}</p>
      )}
      {ballot && archon && (
        <ul className="grid gap-2 sm:grid-cols-2">
          {props.cityIds.map((cityId) => (
            <li key={cityId}>
              <Button
                variant="secondary"
                icon={<Vote />}
                className="h-auto min-h-14 w-full justify-start py-3 text-left aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
                aria-disabled={busy}
                onClick={() => void vote(ballot, cityId)}
              >
                {t('league.election.voteFor', { city: city(cityId) })}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {last && (
        <div className="flex flex-col gap-1 text-sm">
          {last.outcome && OUTCOMES.includes(last.outcome) && (
            <p className="font-medium">
              {t(`league.election.${last.outcome}`, {
                city: last.hegemonCityId ? city(last.hegemonCityId) : '',
              })}
            </p>
          )}
          <ul>
            {tally?.map((row) => (
              <li key={row.cityId}>
                {t('league.election.votes', { count: row.votes, city: city(row.cityId) })}
              </li>
            ))}
          </ul>
        </div>
      )}
      <p
        ref={noticeElement}
        tabIndex={-1}
        role={notice?.kind ?? 'status'}
        className={noticeClass(notice?.kind)}
      >
        {notice?.text ?? ''}
      </p>
    </Card>
  );
}
