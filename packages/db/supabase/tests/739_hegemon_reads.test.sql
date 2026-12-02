begin;
select plan(21);

-- Lectures de l'élection de l'hégémon (6.5, #739), migration 1020. Monde de test, posé gardes levées : la ligue L
-- (Kallistè 101 hégémon, Elaia 103) a dépouillé hier un vote où 101 et 103 ont choisi Elaia, partie depuis, et vote de
-- nouveau : Kallistè a déjà voté. Alice est métèque de Kallistè, Bob citoyen d'Ampelos (104, hors de L), Carole a une
-- maison dans un second monde, Damien aucune.
insert into game.worlds (id, slug, name) values ('00000000-0000-7000-8000-0000007392f2', 'monde-deux-739', 'Monde deux');
insert into auth.users (id, email)
select ('00000000-0000-4000-8000-0000007392a' || n)::uuid, 'hegemon-reads-' || n || '@example.test'
from unnest(array['1', '2', '3', '4']) n;
insert into game.houses (id, world_id, user_id, name, blazon)
select ('00000000-0000-7000-8000-0000007392a' || n)::uuid, w::uuid, ('00000000-0000-4000-8000-0000007392a' || n)::uuid, h, '{}'
from (values ('1', '01900000-0000-7000-8000-000000000001', 'Alcméonides'), ('2', '01900000-0000-7000-8000-000000000001', 'Bouzyges'),
  ('3', '00000000-0000-7000-8000-0000007392f2', 'Philaïdes')) as v (n, w, h);
insert into game.citizenships (house_id, city_id, status) values
  ('00000000-0000-7000-8000-0000007392a1', '01900000-0000-7000-8000-000000000101', 'metic'),
  ('00000000-0000-7000-8000-0000007392a2', '01900000-0000-7000-8000-000000000104', 'metic');
create function pg_temp.c(key text) returns uuid language sql as $$ select ('01900000-0000-7000-8000-000000000' || key)::uuid $$;
create function pg_temp.id(key text) returns uuid language sql as $$ select md5('hegemon-reads-739-' || key)::uuid $$;
alter table game.elections disable trigger elections_guard;
alter table game.offices disable trigger offices_guard;
alter table game.decrees disable trigger decrees_guard;
alter table game.leagues disable trigger leagues_guard;
alter table game.league_members disable trigger league_members_guard;
alter table game.hegemon_elections disable trigger hegemon_elections_guard;
alter table game.hegemon_ballots disable trigger hegemon_ballots_guard;
insert into game.elections (id, world_id, city_id, office, candidacy_opens_at, voting_opens_at, voting_closes_at, term_ends_at, tallied_at)
values (pg_temp.id('e'), '01900000-0000-7000-8000-000000000001', pg_temp.c('101'), 'archon', now() - interval '4 days',
  now() - interval '3 days', now() - interval '2 days', now() + interval '26 days', now() - interval '2 days');
insert into game.offices (id, world_id, city_id, office, house_id, election_id, starts_at, ends_at)
select pg_temp.id('o'), world_id, city_id, office, '00000000-0000-7000-8000-0000007392a1', id, voting_closes_at, term_ends_at
from game.elections where id = pg_temp.id('e');
insert into game.decrees (id, world_id, city_id, model, params, office_id, proposed_by, proposed_at, voting_closes_at,
  quorum_bps, status, tallied_at, electorate, votes_for, votes_against, applied_at)
select pg_temp.id('d' || c), '01900000-0000-7000-8000-000000000001', pg_temp.c(c), 'league_found', '{"name": "Ligue"}',
       pg_temp.id('o'), '00000000-0000-7000-8000-0000007392a1', now() - interval '9 days', now() - interval '7 days', 0,
       'applied', now() - interval '7 days', 0, 0, 0, now() - interval '7 days'
from unnest(array['101', '103']) c;
insert into game.leagues (id, world_id, name, hegemon_city_id, founding_decree_id, founded_at)
values (pg_temp.id('L'), '01900000-0000-7000-8000-000000000001', 'Ligue de Délos', pg_temp.c('101'), pg_temp.id('d101'),
  now() - interval '7 days');
insert into game.league_members (league_id, world_id, city_id, entry_decree_id, joined_at, left_at, exit_reason)
select pg_temp.id('L'), '01900000-0000-7000-8000-000000000001', pg_temp.c(c), pg_temp.id('d' || c), now() - interval '7 days',
       case c when '103' then now() end, case c when '103' then 'dissolved' end
from unnest(array['101', '103']) c;
insert into game.hegemon_elections (id, world_id, league_id, voting_opens_at, voting_closes_at, term_ends_at, created_at,
  tallied_at, ballots, outcome, hegemon_city_id)
values
  (pg_temp.id('h1'), '01900000-0000-7000-8000-000000000001', pg_temp.id('L'), now() - interval '4 days', now() - interval '1 day',
   now() + interval '2 days', now() - interval '5 days', now() - interval '1 day', 2, 'elected', pg_temp.c('103')),
  (pg_temp.id('h2'), '01900000-0000-7000-8000-000000000001', pg_temp.id('L'), now() - interval '1 hour', now() + interval '2 days',
   now() + interval '30 days', now() - interval '1 day', null, null, null, null);
insert into game.hegemon_ballots (election_id, world_id, city_id, office_id, candidate_city_id, cast_at)
select pg_temp.id(h), '01900000-0000-7000-8000-000000000001', pg_temp.c(c), pg_temp.id('o'), pg_temp.c(t), now() - interval '2 hours'
from (values ('h1', '101', '103'), ('h1', '103', '103'), ('h2', '101', '101')) as v (h, c, t);
alter table game.elections enable trigger elections_guard;
alter table game.offices enable trigger offices_guard;
alter table game.decrees enable trigger decrees_guard;
set constraints game.leagues_hegemon_member, game.league_members_hegemon_member immediate;
alter table game.leagues enable trigger leagues_guard;
set constraints game.leagues_hegemon_member, game.league_members_hegemon_member deferred;
alter table game.league_members enable trigger league_members_guard;
alter table game.hegemon_elections enable trigger hegemon_elections_guard;
alter table game.hegemon_ballots enable trigger hegemon_ballots_guard;

-- Droits : les joueurs lisent, sans la cité choisie ni la charge qui a voté ; un visiteur anonyme ne lit rien.
select is(
  (select string_agg(table_name || '.' || column_name, ' ' order by table_name, column_name) from information_schema.column_privileges
   where table_schema = 'game' and table_name = 'hegemon_ballots' and grantee = 'authenticated'),
  'hegemon_ballots.cast_at hegemon_ballots.city_id hegemon_ballots.election_id', 'd''un bulletin, ni le choix ni la charge');
select ok(not has_table_privilege('anon', format('public.%s', v), 'select'), format('anon ne lit pas public.%s', v))
from unnest(array['hegemon_elections', 'hegemon_election_results', 'my_city_hegemon_ballots']) v;
select ok(not has_function_privilege('anon', 'game.hegemon_election_results()', 'execute'), 'anon ne compte pas les voix');

-- Les lectures du joueur, une ligne de texte par vue.
create temporary table seen (who text, what text, rows text) on commit drop;
grant select, insert on seen to authenticated;
create function pg_temp.look(who text) returns void language plpgsql as $$
begin
  insert into seen
  select who, 'elections', string_agg(format('%s:%s:%s:%s', right(id::text, 4), coalesce(outcome, '-'), coalesce(ballots::text, '-'),
         coalesce(right(hegemon_city_id::text, 3), '-')), ' ' order by voting_closes_at)
  from public.hegemon_elections
  union all
  select who, 'results', string_agg(format('%s:%s:%s', right(election_id::text, 4), right(city_id::text, 3), votes), ' ')
  from public.hegemon_election_results
  union all
  select who, 'ballots', string_agg(format('%s:%s', right(election_id::text, 4), right(city_id::text, 3)), ' ' order by cast_at, election_id)
  from public.my_city_hegemon_ballots;
end $$;
grant execute on function pg_temp.look(text) to authenticated;
create function pg_temp.seen(who text, what text) returns text language sql as $$
  select rows from seen s where s.who = $1 and s.what = $2
$$;
create function pg_temp.short(key text) returns text language sql as $$ select right(pg_temp.id(key)::text, 4) $$;

set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-0000007392a1", "role": "authenticated"}';
select pg_temp.look('alice');
select throws_ok('select candidate_city_id from game.hegemon_ballots', '42501', null, 'Alice ne lit pas le choix de sa cité');
select throws_ok(format('select * from game.hegemon_votes(%L, now())', md5('hegemon-reads-739-h1')::uuid), '42501', null,
  'ni ne compte elle-même les voix');
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-0000007392a2", "role": "authenticated"}';
select pg_temp.look('bob');
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-0000007392a3", "role": "authenticated"}';
select pg_temp.look('carole');
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-0000007392a4", "role": "authenticated"}';
select pg_temp.look('damien');
reset role;

select is(pg_temp.seen('alice', 'elections'), format('%s:elected:2:103 %s:-:-:-', pg_temp.short('h1'), pg_temp.short('h2')),
  'Alice lit le calendrier et l''issue des élections de son monde');
select is(pg_temp.seen('alice', 'results'), format('%s:103:2', pg_temp.short('h1')),
  'et les voix après le dépouillement, comptées à cet instant, même si l''élue est partie depuis ; rien du vote en cours');
select is(pg_temp.seen('alice', 'ballots'), format('%s:101 %s:101', pg_temp.short('h1'), pg_temp.short('h2')),
  'elle lit que sa cité a voté, à chaque vote, et pas le bulletin d''Elaia');
select is(pg_temp.seen('bob', 'elections'), pg_temp.seen('alice', 'elections'), 'Bob, hors de la ligue, lit le même calendrier');
select is(pg_temp.seen('bob', 'results'), pg_temp.seen('alice', 'results'), 'et les mêmes voix');
select is(pg_temp.seen('bob', 'ballots'), null, 'mais aucun bulletin : sa cité ne vote pas');
select is(pg_temp.seen('carole', 'elections'), null, 'Carole, d''un autre monde, ne lit aucune élection');
select is(pg_temp.seen('carole', 'results'), null, 'ni aucune voix');
select is(pg_temp.seen('carole', 'ballots'), null, 'ni aucun bulletin');
select is(pg_temp.seen('damien', 'elections'), null, 'Damien, sans maison, ne lit aucune élection');
select is(pg_temp.seen('damien', 'results'), null, 'ni aucune voix');
select is(pg_temp.seen('damien', 'ballots'), null, 'ni aucun bulletin');
select is(
  (select string_agg(table_name || ':' || privilege_type, ' ' order by table_name, privilege_type) from information_schema.role_table_grants
   where table_schema = 'public' and table_name in ('hegemon_elections', 'hegemon_election_results', 'my_city_hegemon_ballots')
     and grantee = 'authenticated'),
  'hegemon_election_results:SELECT hegemon_elections:SELECT my_city_hegemon_ballots:SELECT', 'les joueurs ne font que lire ces vues');
select is(
  (select string_agg(table_name || ':' || privilege_type, ' ') from information_schema.role_table_grants
   where table_schema = 'game' and table_name in ('hegemon_elections', 'hegemon_ballots') and grantee in ('anon', 'authenticated')),
  null, 'ni table entière ni écriture sur les tables du jeu');

select * from finish();
rollback;
