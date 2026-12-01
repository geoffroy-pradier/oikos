begin;
select plan(28);

-- Jeu d'essai (ticket 875, partie a) : deux mondes, une cité chacun, sous le même nom. Alice a une maison dans le
-- premier, Carole dans le second ; Damien n'a pas de maison. Dans chaque cité : une élection dépouillée, la
-- candidature de la maison du monde, son bulletin, la charge qui en sort et un décret proposé par l'archonte.
-- Chaque identifiant du jeu d'essai finit par le chiffre de son monde (1 ou 2).
insert into game.worlds (id, slug, name) values
  ('00000000-0000-7000-8000-0000008750f1', 'monde-un-875a', 'Monde un'),
  ('00000000-0000-7000-8000-0000008750f2', 'monde-deux-875a', 'Monde deux');
insert into game.cities (id, world_id, slug, name)
select ('00000000-0000-7000-8000-0000008750c' || w)::uuid, ('00000000-0000-7000-8000-0000008750f' || w)::uuid, 'kalliste', 'Kallistè'
from unnest(array['1', '2']) w;
insert into auth.users (id, email)
select ('00000000-0000-4000-8000-0000008750a' || n)::uuid, 'politics-875-' || n || '@example.test'
from unnest(array['0', '1', '2']) n;
insert into game.houses (id, world_id, user_id, name, blazon)
select ('00000000-0000-7000-8000-0000008750a' || w)::uuid, ('00000000-0000-7000-8000-0000008750f' || w)::uuid,
       ('00000000-0000-4000-8000-0000008750a' || w)::uuid, 'Alcméonides', '{}'
from unnest(array['1', '2']) w;
alter table game.elections disable trigger elections_guard;
alter table game.candidacies disable trigger candidacies_guard;
alter table game.ballots disable trigger ballots_guard;
alter table game.decrees disable trigger decrees_guard;
insert into game.elections (id, world_id, city_id, office, candidacy_opens_at, voting_opens_at, voting_closes_at, term_ends_at)
select ('00000000-0000-7000-8000-0000008750e' || w)::uuid, ('00000000-0000-7000-8000-0000008750f' || w)::uuid,
       ('00000000-0000-7000-8000-0000008750c' || w)::uuid, 'archon',
       now() - interval '5 days', now() - interval '3 days', now() - interval '1 hour', now() + interval '27 days'
from unnest(array['1', '2']) w;
insert into game.candidacies (id, election_id, house_id, created_at)
select ('00000000-0000-7000-8000-0000008750d' || w)::uuid, ('00000000-0000-7000-8000-0000008750e' || w)::uuid,
       ('00000000-0000-7000-8000-0000008750a' || w)::uuid, now() - interval '4 days'
from unnest(array['1', '2']) w;
insert into game.ballots (election_id, house_id, candidacy_id, cast_at)
select ('00000000-0000-7000-8000-0000008750e' || w)::uuid, ('00000000-0000-7000-8000-0000008750a' || w)::uuid,
       ('00000000-0000-7000-8000-0000008750d' || w)::uuid, now() - interval '2 days'
from unnest(array['1', '2']) w;
update game.elections set tallied_at = now() where id::text like '00000000-0000-7000-8000-0000008750e_';
insert into game.offices (id, world_id, city_id, office, house_id, election_id, starts_at, ends_at)
select ('00000000-0000-7000-8000-0000008750b' || right(id::text, 1))::uuid, world_id, city_id, office,
       ('00000000-0000-7000-8000-0000008750a' || right(id::text, 1))::uuid, id, voting_closes_at, term_ends_at
from game.elections where id::text like '00000000-0000-7000-8000-0000008750e_';
insert into game.decrees (id, world_id, city_id, model, params, office_id, proposed_by, voting_closes_at, quorum_bps)
select ('00000000-0000-7000-8000-0000008751d' || w)::uuid, ('00000000-0000-7000-8000-0000008750f' || w)::uuid,
       ('00000000-0000-7000-8000-0000008750c' || w)::uuid, 'market_tax_rate', '{"rateBps": 600}',
       ('00000000-0000-7000-8000-0000008750b' || w)::uuid, ('00000000-0000-7000-8000-0000008750a' || w)::uuid,
       now() + interval '1 day', 0
from unnest(array['1', '2']) w;
alter table game.elections enable trigger elections_guard;
alter table game.candidacies enable trigger candidacies_guard;
alter table game.ballots enable trigger ballots_guard;
alter table game.decrees enable trigger decrees_guard;

create function pg_temp.as_player(account text) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims',
    format('{"sub": "00000000-0000-4000-8000-0000008750a%s", "role": "authenticated"}', account), true);
end $$;
create function pg_temp.as_owner() returns void language plpgsql as $$
begin
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
end $$;
-- Mondes (1, 2) des lignes du jeu d'essai que rend une requête d'une colonne d'identifiants, lue sous le rôle courant.
create function pg_temp.seen(query text) returns text language plpgsql as $$
declare
  worlds text;
begin
  execute format($q$select coalesce(string_agg(distinct right(x::text, 1), ' '), '')
                    from (%s) s (x) where x::text like '00000000-0000-7000-8000-00000087%%'$q$, query)
    into worlds;
  return worlds;
end $$;
grant execute on function pg_temp.as_owner(), pg_temp.seen(text) to authenticated;

-- Règles : restrictives, en lecture, pour les seuls joueurs connectés.
select is(
  (select string_agg(tablename || ':' || policyname || ':' || permissive || ':' || array_to_string(roles, ','), ' ' order by tablename)
   from pg_policies where schemaname = 'game' and policyname like '%_same_world'
     and tablename in ('elections', 'candidacies', 'offices', 'decrees')),
  'candidacies:candidacies_same_world:RESTRICTIVE:authenticated decrees:decrees_same_world:RESTRICTIVE:authenticated '
    || 'elections:elections_same_world:RESTRICTIVE:authenticated offices:offices_same_world:RESTRICTIVE:authenticated',
  'une règle restrictive du monde par table de la politique des cités');

-- Le propriétaire voit les deux mondes : le jeu d'essai n'est pas vide.
select is(pg_temp.seen('select city_id from public.elections'), '1 2', 'le jeu d''essai a une élection dans chaque monde');
select is(pg_temp.seen('select election_id from public.election_candidates'), '1 2', 'une candidature dans chaque monde');
select is(pg_temp.seen('select city_id from public.offices'), '1 2', 'une charge dans chaque monde');
select is(pg_temp.seen('select city_id from public.decrees'), '1 2', 'un décret dans chaque monde');
select is(pg_temp.seen('select id from game.elections where tallied_at is not null'), '1 2', 'deux élections dépouillées');

-- Visiteur anonyme : aucune lecture, comme avant.
set local role anon;
select throws_ok('select * from public.' || v, '42501', null, 'anon ne lit pas public.' || v)
from unnest(array['elections', 'election_candidates', 'election_results', 'offices', 'decrees']) v;
reset role;

-- Alice : son monde, rien de l'autre, même désigné par son identifiant.
select pg_temp.as_player('1');
select is(pg_temp.seen('select city_id from public.elections'), '1', 'Alice lit les élections de son monde, et elles seules');
select is(pg_temp.seen('select election_id from public.election_candidates'), '1', 'les candidatures de son monde');
select is(pg_temp.seen('select election_id from public.election_results'), '1', 'les voix des élections de son monde');
select is(pg_temp.seen('select city_id from public.offices'), '1', 'les charges de son monde');
select is(pg_temp.seen('select city_id from public.decrees'), '1', 'les décrets de son monde');
select is(pg_temp.seen($$select id from public.decrees where id = '00000000-0000-7000-8000-0000008751d2'$$), '',
  'un décret d''un autre monde reste invisible, désigné par son identifiant');
select is(pg_temp.seen('select id from game.candidacies'), '1', 'la règle vaut aussi en lecture directe des candidatures');
select is((select votes from public.election_results where election_id = '00000000-0000-7000-8000-0000008750e1'), 1::bigint,
  'le décompte de son monde est intact');
select is((select elected from public.election_results where election_id = '00000000-0000-7000-8000-0000008750e1'), true,
  'et l''élue de son monde y est marquée');
select pg_temp.as_owner();

-- Carole, l'autre monde : la symétrique.
select pg_temp.as_player('2');
select is(pg_temp.seen('select city_id from public.elections'), '2', 'Carole lit les élections de son monde');
select is(pg_temp.seen('select election_id from public.election_candidates'), '2', 'ses candidatures');
select is(pg_temp.seen('select election_id from public.election_results'), '2', 'ses voix');
select is(pg_temp.seen('select city_id from public.offices'), '2', 'ses charges');
select is(pg_temp.seen('select city_id from public.decrees'), '2', 'ses décrets');
select pg_temp.as_owner();

-- Damien, connecté sans maison : rien.
select pg_temp.as_player('0');
select is(
  pg_temp.seen('select city_id from public.elections union all select election_id from public.election_candidates '
    || 'union all select election_id from public.election_results union all select city_id from public.offices '
    || 'union all select city_id from public.decrees'),
  '', 'un compte sans maison ne lit rien de la politique des cités');
select pg_temp.as_owner();

-- Rejeu des migrations qui créent les règles permissives : elles les recréent sans condition ; les règles
-- restrictives tiennent.
drop policy if exists elections_read on game.elections;
create policy elections_read on game.elections for select to authenticated using (true);
drop policy if exists candidacies_read on game.candidacies;
create policy candidacies_read on game.candidacies for select to authenticated using (true);
drop policy if exists offices_read on game.offices;
create policy offices_read on game.offices for select to authenticated using (true);
drop policy if exists decrees_read on game.decrees;
create policy decrees_read on game.decrees for select to authenticated using (true);
select pg_temp.as_player('1');
select is(
  pg_temp.seen('select city_id from public.elections union all select election_id from public.election_candidates '
    || 'union all select city_id from public.offices union all select city_id from public.decrees'),
  '1', 'après le rejeu des règles permissives, Alice ne lit que son monde');
select pg_temp.as_owner();

-- Le service lit toujours les deux mondes (compte sous `oikos_service`, assertion au propriétaire).
set local role oikos_service;
select set_config('oikos_test.service_875a',
  (select count(*) from game.elections e join game.decrees d on d.city_id = e.city_id
   where e.id::text like '00000000-0000-7000-8000-0000008750e_')::text, true);
reset role;
select is(current_setting('oikos_test.service_875a')::bigint, 2::bigint, 'le service lit la politique des deux mondes');

select * from finish();
rollback;
