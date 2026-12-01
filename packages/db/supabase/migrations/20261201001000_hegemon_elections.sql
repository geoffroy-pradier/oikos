-- Élection de la cité hégémon d'une ligue (docs/specs/06-cites-politique-communaute.md, 6.5 ; ticket 739).
-- La clôture ouvre une élection par ligue en activité et par mandat ; pendant le vote, l'archonte en charge de chaque
-- cité membre vote, par l'API, une fois pour sa cité, pour une cité membre ; la clôture qui suit la fin du vote dépouille.
-- La cité la plus votée, seule en tête, devient hégémon ; une égalité, sans bulletin comprise, garde l'hégémon sortant.
-- Passage de l'hégémonie : migration 1010 ; lectures des joueurs : migration 1020.
-- Rejouable ; le code précédent n'écrit ni ne lit ces tables.

create table if not exists game.hegemon_elections (
  id uuid primary key default game.uuid_v7(),
  world_id uuid not null,
  league_id uuid not null,
  voting_opens_at timestamptz not null,
  -- Fin du vote : début du mandat, à la clôture qui dépouille.
  voting_closes_at timestamptz not null,
  term_ends_at timestamptz not null,
  created_at timestamptz not null default now(),
  -- Dépouillement : instant, bulletins comptés, issue, et hégémon qui en sort (nul si la ligue est dissoute) ; nuls avant.
  -- Au plus cinq bulletins, un par cité membre (`league_members_at_most_five`, migration 500) : `HegemonElected` le recopie.
  tallied_at timestamptz,
  ballots integer check (ballots >= 0),
  outcome text check (outcome in ('elected', 'tie', 'dissolved')),
  hegemon_city_id uuid,
  constraint hegemon_elections_id_world unique (id, world_id),
  constraint hegemon_elections_league_same_world foreign key (league_id, world_id) references game.leagues (id, world_id),
  constraint hegemon_elections_hegemon_same_world foreign key (hegemon_city_id, world_id) references game.cities (id, world_id),
  constraint hegemon_elections_calendar check (voting_opens_at < voting_closes_at and voting_closes_at < term_ends_at),
  constraint hegemon_elections_one_per_term unique (league_id, voting_closes_at),
  constraint hegemon_elections_tally check (
    (tallied_at is null) = (outcome is null) and (tallied_at is null) = (ballots is null)
    and (hegemon_city_id is null) = (outcome is null or outcome = 'dissolved'))
);
-- Au plus une élection non dépouillée par ligue : une clôture rejouée n'en ouvre pas une seconde.
create unique index if not exists hegemon_elections_one_open_idx on game.hegemon_elections (league_id) where tallied_at is null;
create index if not exists hegemon_elections_world_open_idx on game.hegemon_elections (world_id, voting_closes_at)
  where tallied_at is null;
create index if not exists hegemon_elections_hegemon_city_idx on game.hegemon_elections (hegemon_city_id);

create table if not exists game.hegemon_ballots (
  id uuid primary key default game.uuid_v7(),
  election_id uuid not null,
  world_id uuid not null,
  -- Cité qui vote, par la charge de son archonte, et cité qu'elle choisit.
  city_id uuid not null,
  office_id uuid not null references game.offices (id),
  candidate_city_id uuid not null,
  cast_at timestamptz not null default now(),
  constraint hegemon_ballots_one_per_city unique (election_id, city_id),
  constraint hegemon_ballots_election_same_world foreign key (election_id, world_id)
    references game.hegemon_elections (id, world_id),
  constraint hegemon_ballots_city_same_world foreign key (city_id, world_id) references game.cities (id, world_id),
  constraint hegemon_ballots_candidate_same_world foreign key (candidate_city_id, world_id) references game.cities (id, world_id)
);
create index if not exists hegemon_ballots_city_idx on game.hegemon_ballots (city_id);
create index if not exists hegemon_ballots_office_idx on game.hegemon_ballots (office_id);
create index if not exists hegemon_ballots_candidate_idx on game.hegemon_ballots (candidate_city_id);

-- Voix de chaque cité choisie à un instant : seuls comptent les bulletins d'une cité membre de la ligue à cet instant,
-- pour une cité membre à cet instant. Une sortie datée de l'instant même ne compte plus, une entrée datée de lui compte.
-- La garde du dépouillement, le moteur et les résultats lus par les joueurs comptent par elle.
create or replace function game.hegemon_votes(p_election_id uuid, p_at timestamptz)
returns table (city_id uuid, votes integer)
language sql stable
set search_path = ''
as $$
  select b.candidate_city_id, count(*)::integer
  from game.hegemon_ballots b
  join game.hegemon_elections e on e.id = b.election_id
  where b.election_id = p_election_id
    and exists (select 1 from game.league_members m
                where m.league_id = e.league_id and m.city_id = b.city_id
                  and m.joined_at <= p_at and (m.left_at is null or p_at < m.left_at))
    and exists (select 1 from game.league_members m
                where m.league_id = e.league_id and m.city_id = b.candidate_city_id
                  and m.joined_at <= p_at and (m.left_at is null or p_at < m.left_at))
  group by b.candidate_city_id;
$$;
revoke execute on function game.hegemon_votes(uuid, timestamptz) from public, anon, authenticated;
grant execute on function game.hegemon_votes(uuid, timestamptz) to oikos_service;

-- Élection : ouverte maintenant, non dépouillée, pour une ligue en activité ; son calendrier ne change plus. Seul le
-- dépouillement la modifie, une fois, daté de sa transaction, jamais avant la fin du vote. La base recompte alors les
-- voix et n'admet que l'issue qu'elles donnent : la cité seule en tête, l'hégémon du moment à égalité, rien si la ligue
-- est dissoute.
create or replace function game.guard_hegemon_election() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  league game.leagues;
  counted integer;
  top_city uuid;
  top_votes integer;
  second_votes integer;
  expected text;
begin
  if tg_op = 'INSERT' then
    if new.created_at is distinct from now() or new.tallied_at is not null then
      raise exception 'a hegemon election opens now, untallied' using errcode = 'restrict_violation';
    end if;
    if not exists (select 1 from game.leagues l where l.id = new.league_id and l.dissolved_at is null) then
      raise exception 'a dissolved league elects no hegemon'
        using errcode = 'check_violation', constraint = 'hegemon_elections_league_active';
    end if;
    return new;
  end if;
  if (new.id, new.world_id, new.league_id, new.voting_opens_at, new.voting_closes_at, new.term_ends_at, new.created_at)
     is distinct from (old.id, old.world_id, old.league_id, old.voting_opens_at, old.voting_closes_at, old.term_ends_at,
      old.created_at) then
    raise exception 'a hegemon election calendar is immutable' using errcode = 'restrict_violation';
  end if;
  if old.tallied_at is not null or new.tallied_at is distinct from now() then
    raise exception 'a hegemon election is tallied once, now' using errcode = 'restrict_violation';
  end if;
  if now() < old.voting_closes_at then
    raise exception 'a hegemon election is tallied after its vote' using errcode = 'restrict_violation';
  end if;
  select * into league from game.leagues l where l.id = new.league_id;
  select coalesce(sum(v.votes), 0) into counted from game.hegemon_votes(new.id, now()) v;
  select v.city_id, v.votes into top_city, top_votes from game.hegemon_votes(new.id, now()) v order by v.votes desc limit 1;
  select v.votes into second_votes from game.hegemon_votes(new.id, now()) v order by v.votes desc offset 1 limit 1;
  expected := case when league.dissolved_at is not null then 'dissolved'
                   when top_city is null or top_votes = second_votes then 'tie'
                   else 'elected' end;
  if (new.ballots, new.outcome, new.hegemon_city_id)
     is distinct from (counted, expected, case expected when 'elected' then top_city
                                                        when 'tie' then league.hegemon_city_id end) then
    raise exception 'a hegemon tally follows its ballots' using errcode = 'restrict_violation';
  end if;
  return new;
end;
$$;

-- Bulletin : déposé maintenant, pendant le vote, au nom de sa cité par la charge en cours, non quittée, de son archonte,
-- pour une cité ; les deux sont membres de la ligue à cet instant. Un par cité et par élection (contrainte unique), même
-- si l'archonte change ; il ne change plus. Verrous partagés, la charge puis l'élection, dans l'ordre de la clôture (un
-- ostracisme quitte la charge avant le dépouillement) : la clôture attend le bulletin et le compte, ou le bulletin
-- l'attend et se voit refuser.
create or replace function game.guard_hegemon_ballot() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  election game.hegemon_elections;
begin
  if tg_op = 'UPDATE' then
    raise exception 'a hegemon ballot is final' using errcode = 'restrict_violation';
  end if;
  if new.cast_at is distinct from now() then
    raise exception 'a hegemon ballot is cast now' using errcode = 'restrict_violation';
  end if;
  perform 1 from game.offices o
  where o.id = new.office_id and o.office = 'archon' and o.city_id = new.city_id
    and o.starts_at <= now() and now() < o.ends_at and o.vacated_at is null
  for share;
  if not found then
    raise exception 'only the archon in office votes for the city'
      using errcode = 'check_violation', constraint = 'hegemon_ballots_archon_only';
  end if;
  select * into election from game.hegemon_elections e where e.id = new.election_id for share;
  if election.tallied_at is not null or now() < election.voting_opens_at or now() >= election.voting_closes_at then
    raise exception 'outside the voting period' using errcode = 'check_violation', constraint = 'hegemon_ballots_voting_period';
  end if;
  if not exists (select 1 from game.league_members m
                 where m.league_id = election.league_id and m.city_id = new.city_id and m.left_at is null) then
    raise exception 'only a member city votes' using errcode = 'check_violation', constraint = 'hegemon_ballots_member_only';
  end if;
  if not exists (select 1 from game.league_members m
                 where m.league_id = election.league_id and m.city_id = new.candidate_city_id and m.left_at is null) then
    raise exception 'only a member city is chosen' using errcode = 'check_violation', constraint = 'hegemon_ballots_candidate_member';
  end if;
  return new;
end;
$$;
revoke execute on function game.guard_hegemon_election(), game.guard_hegemon_ballot()
  from public, anon, authenticated, oikos_service;
drop trigger if exists hegemon_elections_guard on game.hegemon_elections;
create trigger hegemon_elections_guard before insert or update on game.hegemon_elections
  for each row execute function game.guard_hegemon_election();
drop trigger if exists hegemon_ballots_guard on game.hegemon_ballots;
create trigger hegemon_ballots_guard before insert or update on game.hegemon_ballots
  for each row execute function game.guard_hegemon_ballot();

-- Droits du service : ni identifiant, ni date que la garde fixe, aucune suppression. Les verrous partagés de la garde
-- des bulletins exigent le droit de modifier une colonne des élections et des charges (migration 9222).
alter table game.hegemon_elections enable row level security;
alter table game.hegemon_ballots enable row level security;
revoke all on game.hegemon_elections, game.hegemon_ballots from public, anon, authenticated, oikos_service;
grant select on game.hegemon_elections, game.hegemon_ballots to oikos_service;
grant insert (world_id, league_id, voting_opens_at, voting_closes_at, term_ends_at) on game.hegemon_elections to oikos_service;
grant update (tallied_at, ballots, outcome, hegemon_city_id) on game.hegemon_elections to oikos_service;
grant insert (election_id, world_id, city_id, office_id, candidate_city_id) on game.hegemon_ballots to oikos_service;
drop policy if exists service_all on game.hegemon_elections;
create policy service_all on game.hegemon_elections for all to oikos_service using (true) with check (true);
drop policy if exists service_all on game.hegemon_ballots;
create policy service_all on game.hegemon_ballots for all to oikos_service using (true) with check (true);
