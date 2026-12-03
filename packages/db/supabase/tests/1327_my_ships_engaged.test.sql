begin;
select plan(21);

-- Galères engagées lues par leur joueur (6.5, 12, #1327), migration 20261201005900. Un monde à lui : Kallistè (f1) déclare
-- un embargo à Elaia (f2) et un blocus à Halos (f3). Alice, citoyenne de Kallistè, a trois galères à quai à Kallistè (g1,
-- g2, g3) ; Dion, citoyen d'Elaia, en a une à Elaia (g5). Chloé a un compte sans maison. Conflits posés gardes levées ;
-- contributions écrites sous le rôle de service, contrôles différés joués aussitôt (comme le pgTAP 742).
insert into game.worlds (id, slug, name) values ('01900000-0000-7000-8000-0000013270f0', 'engagees', 'Engagées');
insert into game.cities (id, world_id, slug, name)
select ('01900000-0000-7000-8000-0000013270f' || n)::uuid, '01900000-0000-7000-8000-0000013270f0', s, s
from (values ('1', 'kalliste'), ('2', 'elaia'), ('3', 'halos')) c (n, s);
insert into auth.users (id, email)
select ('00000000-0000-4000-8000-0000013270a' || n)::uuid, 'engaged-' || n || '@example.test' from unnest(array[1, 4, 7]) n;
insert into game.houses (id, world_id, user_id, name, blazon)
select ('00000000-0000-7000-8000-0000013270a' || n)::uuid, '01900000-0000-7000-8000-0000013270f0',
  ('00000000-0000-4000-8000-0000013270a' || n)::uuid, name, '{}'
from (values (1, 'Alcméonides'), (4, 'Dionysides')) h (n, name);
insert into game.citizenships (house_id, city_id)
values ('00000000-0000-7000-8000-0000013270a1', '01900000-0000-7000-8000-0000013270f1'),
  ('00000000-0000-7000-8000-0000013270a4', '01900000-0000-7000-8000-0000013270f2');
alter table game.citizenships disable trigger citizenships_guard;
update game.citizenships set status = 'citizen' where house_id::text like '00000000-0000-7000-8000-0000013270a_';
alter table game.citizenships enable trigger citizenships_guard;
insert into game.ships (id, world_id, house_id, class_id, docked_city_id)
select ('00000000-0000-7000-8000-0000013270d' || n)::uuid, '01900000-0000-7000-8000-0000013270f0',
  ('00000000-0000-7000-8000-0000013270a' || h)::uuid, 'trireme', ('01900000-0000-7000-8000-0000013270f' || c)::uuid
from (values (1, 1, 1), (2, 1, 1), (3, 1, 1), (5, 4, 2)) s (n, h, c);
alter table game.elections disable trigger elections_guard;
alter table game.offices disable trigger offices_guard;
alter table game.decrees disable trigger decrees_guard;
alter table game.conflicts disable trigger conflicts_guard;
insert into game.elections (id, world_id, city_id, office, candidacy_opens_at, voting_opens_at, voting_closes_at, term_ends_at, tallied_at)
values (md5('office-1327')::uuid, '01900000-0000-7000-8000-0000013270f0', '01900000-0000-7000-8000-0000013270f1', 'archon',
  now() - interval '8 days', now() - interval '4 days', now() - interval '1 day', now() + interval '27 days', now());
insert into game.offices (id, world_id, city_id, office, house_id, election_id, starts_at, ends_at)
select id, world_id, city_id, office, '00000000-0000-7000-8000-0000013270a1', id, voting_closes_at, term_ends_at
from game.elections where id = md5('office-1327')::uuid;
insert into game.decrees (id, world_id, city_id, model, params, office_id, proposed_by, proposed_at, voting_closes_at,
  quorum_bps, status, tallied_at, electorate, votes_for, votes_against)
select md5('decree-1327-' || t)::uuid, '01900000-0000-7000-8000-0000013270f0', '01900000-0000-7000-8000-0000013270f1',
  'conflict_declare', jsonb_build_object('kind', k, 'targetCityId', '01900000-0000-7000-8000-0000013270f' || t),
  md5('office-1327')::uuid, '00000000-0000-7000-8000-0000013270a1', now() - interval '6 days', now() - interval '4 days', 0,
  'adopted', now() - interval '4 days', 0, 0, 0
from (values ('2', 'embargo'), ('3', 'blockade')) d (t, k);
insert into game.conflicts (id, world_id, kind, declaration_decree_id, declaring_city_id, target_city_id, effect_bps, start_day, end_day)
select ('00000000-0000-7000-8000-0000013270e' || t)::uuid, '01900000-0000-7000-8000-0000013270f0', k, md5('decree-1327-' || t)::uuid,
  '01900000-0000-7000-8000-0000013270f1', ('01900000-0000-7000-8000-0000013270f' || t)::uuid, 0, 100, 107
from (values ('2', 'embargo'), ('3', 'blockade')) d (t, k);
alter table game.elections enable trigger elections_guard;
alter table game.offices enable trigger offices_guard;
alter table game.decrees enable trigger decrees_guard;
alter table game.conflicts enable trigger conflicts_guard;

create function pg_temp.as_service(statement text) returns void language plpgsql as $$
begin
  perform set_config('role', 'oikos_service', true);
  execute statement;
  perform set_config('role', 'none', true);
end $$;
-- La maison `house` engage sa galère `ship` dans le conflit `conflict`, par une contribution de sa valeur.
create function pg_temp.engage(ship integer, house integer, conflict text) returns void language plpgsql as $f$
begin
  perform pg_temp.as_service(format($s$do $d$ declare c uuid; begin
    insert into game.conflict_contributions (world_id, conflict_id, house_id, city_id, side, oboles, galleys_oboles)
      values ('01900000-0000-7000-8000-0000013270f0', %1$L, %2$L, %3$L, %4$L, 0, 4000) returning id into c;
    insert into game.conflict_galleys (conflict_id, ship_id, world_id, house_id, contribution_id, class_id, value_oboles)
      values (%1$L, %5$L, '01900000-0000-7000-8000-0000013270f0', %2$L, c, 'trireme', 4000);
    set constraints all immediate; set constraints all deferred; end $d$ $s$,
    ('00000000-0000-7000-8000-0000013270e' || conflict)::uuid, ('00000000-0000-7000-8000-0000013270a' || house)::uuid,
    ('01900000-0000-7000-8000-0000013270f' || case when house = 1 then 1 else 2 end)::uuid,
    case when house = 1 then 'declarer' else 'target' end, ('00000000-0000-7000-8000-0000013270d' || ship)::uuid));
end$f$;
create function pg_temp.login(account integer) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-4000-8000-0000013270a' || account,
    'role', 'authenticated')::text, true);
end $$;
-- Les navires lus par le compte connecté : galère (dernier chiffre) et conflit qui l'engage (dernier chiffre, ou -).
create function pg_temp.fleet() returns text language sql as $$
  select coalesce(string_agg(right(id::text, 1) || ':' || coalesce(right(engaged_conflict_id::text, 1), '-'), ' '
    order by id), '') from public.my_ships
$$;
grant execute on function pg_temp.fleet() to authenticated, anon;

-- Alice engage g1 dans l'embargo et g2 dans le blocus ; Dion engage g5 dans l'embargo.
select pg_temp.engage(1, 1, '2');
select pg_temp.engage(2, 1, '3');
select pg_temp.engage(5, 4, '2');

select pg_temp.login(1);
select is(pg_temp.fleet(), '1:2 2:3 3:-', 'Alice lit chaque galère engagée avec son conflit, g3 libre');
select is((select string_agg(right(ship_id::text, 1) || '>' || right(conflict_id::text, 1), ' ' order by ship_id)
           from game.conflict_galleys), '1>2 2>3', 'Alice ne lit que les engagements de sa maison');
select is((select count(*) from game.conflict_galleys where house_id = '00000000-0000-7000-8000-0000013270a4'),
  0::bigint, 'pas celui de Dion, même en le visant');
select is((select count(*) from public.my_ships where id = '00000000-0000-7000-8000-0000013270d5'), 0::bigint,
  'ni la galère de Dion');
select throws_ok('select world_id from game.conflict_galleys', '42501', null, 'ni le monde d''un engagement');
select throws_ok('select contribution_id from game.conflict_galleys', '42501', null, 'ni sa contribution');
select throws_ok('select value_oboles, class_id from game.conflict_galleys', '42501', null, 'ni sa classe et sa valeur');
select throws_ok($$insert into game.conflict_galleys (conflict_id, ship_id, world_id, house_id, contribution_id, class_id,
    value_oboles) values ('00000000-0000-7000-8000-0000013270e3', '00000000-0000-7000-8000-0000013270d3',
    '01900000-0000-7000-8000-0000013270f0', '00000000-0000-7000-8000-0000013270a1', gen_random_uuid(), 'trireme', 1)$$,
  '42501', null, 'Alice n''engage rien elle-même');
select throws_ok($$delete from game.conflict_galleys$$, '42501', null, 'ni ne libère sa galère');
select throws_ok($$update game.conflict_galleys set conflict_id = conflict_id$$, '42501', null, 'ni ne la change de conflit');
select throws_ok($$update public.my_ships set engaged_conflict_id = null$$, '0A000', null, 'ni par la vue, dont la colonne ne s''écrit pas');
reset role;

select pg_temp.login(4);
select is(pg_temp.fleet(), '5:2', 'Dion lit sa seule galère, engagée');
select is((select string_agg(right(ship_id::text, 1), ' ') from game.conflict_galleys), '5',
  'et son seul engagement, aucun d''Alice');
reset role;

select pg_temp.login(7);
select is(pg_temp.fleet(), '', 'un compte sans maison ne lit aucune galère');
select is((select count(*) from game.conflict_galleys), 0::bigint, 'ni aucun engagement');
reset role;

set local role anon;
select throws_ok('select * from public.my_ships', '42501', null, 'un visiteur anonyme ne lit pas les navires');
select throws_ok('select conflict_id from game.conflict_galleys', '42501', null, 'ni les engagements');
reset role;

-- Le blocus fini, g2 n'est plus engagée ; g1 l'est encore. Rengagée dans l'embargo en cours, g2 le dit.
alter table game.conflicts disable trigger conflicts_end_guard;
update game.conflicts set ended_at = now(), ended_day = 101, outcome = 'expired' where id = '00000000-0000-7000-8000-0000013270e3';
alter table game.conflicts enable trigger conflicts_end_guard;
select pg_temp.login(1);
select is(pg_temp.fleet(), '1:2 2:- 3:-', 'un conflit fini n''engage plus sa galère');
select is((select count(*) from game.conflict_galleys), 2::bigint, 'l''engagement passé reste lisible dans la table');
reset role;
select pg_temp.engage(2, 1, '2');
select pg_temp.login(1);
select is(pg_temp.fleet(), '1:2 2:2 3:-', 'seul compte le conflit en cours où la galère est engagée');
reset role;

-- Droits : trois colonnes lues par authenticated, rien pour anon.
select is((select string_agg(column_name::text, ',' order by column_name::text collate "C")
           from information_schema.column_privileges
           where grantee = 'authenticated' and table_schema = 'game' and table_name = 'conflict_galleys'),
  'conflict_id,house_id,ship_id', 'authenticated lit le conflit, la galère et la maison, rien d''autre');

select * from finish();
rollback;
