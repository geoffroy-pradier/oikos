begin;
select plan(11);

-- L'hégémonie passe par élection (6.5, #739). Posés gardes levées : L (101 hégémon, 103, 104), dont le vote, clos depuis
-- une heure, élit Elaia (103) ; N (121 hégémon, 122), qui élit Gamelia (122) ; T (125 hégémon, 126, 127), à égalité, qui a
-- élu 126 hier sans que l'hégémonie ait changé. Les bulletins et la charge qui les porte sont posés tels quels.
insert into auth.users (id, email) values ('00000000-0000-4000-8000-0000007391aa', 'hegemony-a@example.test');
insert into game.houses (id, world_id, user_id, name, blazon) values ('00000000-0000-7000-8000-0000007391a1',
  '01900000-0000-7000-8000-000000000001', '00000000-0000-4000-8000-0000007391aa', 'Alcméonides', '{}');
create function pg_temp.c(key text) returns uuid language sql as $$ select ('01900000-0000-7000-8000-000000000' || key)::uuid $$;
create function pg_temp.id(key text) returns uuid language sql as $$ select md5('hegemony-739-' || key)::uuid $$;
alter table game.elections disable trigger elections_guard;
alter table game.offices disable trigger offices_guard;
alter table game.decrees disable trigger decrees_guard;
alter table game.leagues disable trigger leagues_guard;
alter table game.league_members disable trigger league_members_guard;
alter table game.hegemon_elections disable trigger hegemon_elections_guard;
alter table game.hegemon_ballots disable trigger hegemon_ballots_guard;
insert into game.elections (id, world_id, city_id, office, candidacy_opens_at, voting_opens_at, voting_closes_at, term_ends_at, tallied_at)
values (pg_temp.id('e'), '01900000-0000-7000-8000-000000000001', pg_temp.c('101'), 'archon', now() - interval '4 days',
  now() - interval '3 days', now() - interval '1 day', now() + interval '27 days', now() - interval '1 day');
insert into game.offices (id, world_id, city_id, office, house_id, election_id, starts_at, ends_at)
select pg_temp.id('o'), world_id, city_id, office, '00000000-0000-7000-8000-0000007391a1', id, voting_closes_at, term_ends_at
from game.elections where id = pg_temp.id('e');
insert into game.decrees (id, world_id, city_id, model, params, office_id, proposed_by, proposed_at, voting_closes_at,
  quorum_bps, status, tallied_at, electorate, votes_for, votes_against, applied_at)
select pg_temp.id('d' || k), '01900000-0000-7000-8000-000000000001', pg_temp.c(c), m,
       case m when 'league_found' then '{"name": "Ligue"}'::jsonb else '{}' end, pg_temp.id('o'),
       '00000000-0000-7000-8000-0000007391a1', now() - interval '9 days', now() - interval '7 days', 0, s,
       now() - interval '7 days', 0, 0, 0, case s when 'applied' then now() - interval '7 days' end
from (values ('101', '101', 'league_found', 'applied'), ('103', '103', 'league_found', 'applied'),
  ('104', '104', 'league_found', 'applied'), ('121', '121', 'league_found', 'applied'), ('122', '122', 'league_found', 'applied'),
  ('125', '125', 'league_found', 'applied'), ('126', '126', 'league_found', 'applied'), ('127', '127', 'league_found', 'applied'),
  ('leave', '125', 'league_leave', 'adopted')) as v (k, c, m, s);
insert into game.leagues (id, world_id, name, hegemon_city_id, founding_decree_id, founded_at)
select pg_temp.id('l' || k), '01900000-0000-7000-8000-000000000001', 'Ligue ' || k, pg_temp.c(c), pg_temp.id('d' || c),
       now() - interval '7 days'
from (values ('L', '101'), ('N', '121'), ('T', '125')) as v (k, c);
insert into game.league_members (league_id, world_id, city_id, entry_decree_id, joined_at)
select pg_temp.id('l' || k), '01900000-0000-7000-8000-000000000001', pg_temp.c(c), pg_temp.id('d' || c),
       now() - interval '7 days' + d * interval '1 hour'
from (values ('L', '101', 0), ('L', '103', 1), ('L', '104', 2), ('N', '121', 0), ('N', '122', 1), ('T', '125', 0),
  ('T', '126', 1), ('T', '127', 2)) as v (k, c, d);
insert into game.hegemon_elections (id, world_id, league_id, voting_opens_at, voting_closes_at, term_ends_at, created_at,
  tallied_at, ballots, outcome, hegemon_city_id)
select pg_temp.id('h' || k), '01900000-0000-7000-8000-000000000001', pg_temp.id('l' || left(k, 1)), now() - interval '3 days',
       now() - c * interval '1 hour', now() + interval '20 days', now() - interval '4 days',
       case k when 'T0' then now() - interval '1 day' end, case k when 'T0' then 0 end, case k when 'T0' then 'elected' end,
       case k when 'T0' then pg_temp.c('126') end
from (values ('L', 1), ('N', 1), ('T', 1), ('T0', 24)) as v (k, c);
insert into game.hegemon_ballots (election_id, world_id, city_id, office_id, candidate_city_id, cast_at)
select pg_temp.id('h' || k), '01900000-0000-7000-8000-000000000001', pg_temp.c(c), pg_temp.id('o'), pg_temp.c(t),
       now() - interval '2 hours'
from (values ('L', '101', '101'), ('L', '103', '103'), ('L', '104', '103'), ('N', '121', '122'), ('T', '125', '126'),
  ('T', '126', '125')) as v (k, c, t);
alter table game.elections enable trigger elections_guard;
alter table game.offices enable trigger offices_guard;
alter table game.decrees enable trigger decrees_guard;
set constraints game.leagues_hegemon_member, game.league_members_hegemon_member immediate;
alter table game.leagues enable trigger leagues_guard;
set constraints game.leagues_hegemon_member, game.league_members_hegemon_member deferred;
alter table game.league_members enable trigger league_members_guard;
alter table game.hegemon_elections enable trigger hegemon_elections_guard;
alter table game.hegemon_ballots enable trigger hegemon_ballots_guard;

create function pg_temp.as_service(statement text) returns void language plpgsql as $$
begin
  perform set_config('role', 'oikos_service', true);
  execute statement;
  perform set_config('role', 'none', true);
end $$;
create function pg_temp.svc(statement text) returns text language sql as $$
  select format('select pg_temp.as_service(%L)', statement)
$$;
create function pg_temp.hegemon(league text, city text) returns text language sql as $$
  select pg_temp.svc(format('update game.leagues set hegemon_city_id = %L where id = %L', pg_temp.c(city), pg_temp.id('l' || league)))
$$;
create function pg_temp.tally(league text, ballots integer, outcome text, hegemon text) returns text language sql as $$
  select pg_temp.svc(format('update game.hegemon_elections set tallied_at = now(), ballots = %s, outcome = %L, '
    'hegemon_city_id = %L where id = %L', ballots, outcome, pg_temp.c(hegemon), pg_temp.id('h' || league)))
$$;

select throws_ok(pg_temp.hegemon('L', '103'), '23001', null, 'l''hégémonie ne passe pas avant le dépouillement');
select throws_ok(pg_temp.hegemon('T', '126'), '23001', null, 'ni par un dépouillement d''une autre transaction');
select lives_ok(pg_temp.tally('L', 3, 'elected', '103'), 'le vote de L élit Elaia');
select throws_ok(pg_temp.hegemon('T', '103'), '23001', null, 'ni à l''élue d''une autre ligue');
select throws_ok(pg_temp.hegemon('L', '104'), '23001', null, 'l''hégémonie ne va qu''à l''élue');
select lives_ok(pg_temp.hegemon('L', '103'), 'elle passe à l''élue');
select lives_ok('set constraints game.hegemon_elections_league_hegemon immediate',
  'à la validation, L a l''hégémon que son dépouillement a donné');
select throws_ok(pg_temp.tally('N', 1, 'elected', '122'), '23514', 'a league has the hegemon its tally elects',
  'un dépouillement qui élit sans que l''hégémonie passe n''est pas validé');
select lives_ok(pg_temp.tally('T', 2, 'tie', '125'), 'une égalité garde l''hégémon : rien à changer');
select throws_ok(pg_temp.hegemon('T', '126'), '23001', null, 'et l''hégémonie ne passe pas');
-- L'hégémon gardé par l'égalité s'en va : l'hégémonie passe au plus ancien membre restant, comme avant.
select pg_temp.as_service(format('update game.league_members set left_at = now(), exit_reason = ''left'', exit_decree_id = %L '
  'where city_id = %L and left_at is null', pg_temp.id('dleave'), pg_temp.c('125')));
select lives_ok(pg_temp.hegemon('T', '126'), 'l''hégémon parti, elle va au plus ancien membre restant');

select * from finish();
rollback;
