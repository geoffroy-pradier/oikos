begin;
select plan(15);

-- Galères engagées dans un conflit (6.5, 4.6, #742), migration 1310. Un monde à lui : Kallistè (f1) déclare un embargo à
-- Elaia (f2) et un blocus à Halos (f3). Alice, citoyenne de Kallistè, a quatre galères : g1 et g2 à quai à Kallistè, g3 en
-- mer, g4 désarmée ; Dion, citoyen d'Elaia, en a une, g5. Conflits posés gardes levées ; contributions et voyages écrits
-- sous le rôle de service, contrôles différés joués aussitôt.
insert into game.worlds (id, slug, name) values ('01900000-0000-7000-8000-0000007422f0', 'galeres', 'Galères');
insert into game.cities (id, world_id, slug, name)
select ('01900000-0000-7000-8000-0000007422f' || n)::uuid, '01900000-0000-7000-8000-0000007422f0', s, s
from (values ('1', 'kalliste'), ('2', 'elaia'), ('3', 'halos')) c (n, s);
insert into auth.users (id, email)
select ('00000000-0000-4000-8000-0000007422a' || n)::uuid, 'galleys-' || n || '@example.test' from unnest(array[1, 4]) n;
insert into game.houses (id, world_id, user_id, name, blazon)
select ('00000000-0000-7000-8000-0000007422a' || n)::uuid, '01900000-0000-7000-8000-0000007422f0',
  ('00000000-0000-4000-8000-0000007422a' || n)::uuid, name, '{}'
from (values (1, 'Alcméonides'), (4, 'Dionysides')) h (n, name);
insert into game.citizenships (house_id, city_id)
values ('00000000-0000-7000-8000-0000007422a1', '01900000-0000-7000-8000-0000007422f1'),
  ('00000000-0000-7000-8000-0000007422a4', '01900000-0000-7000-8000-0000007422f2');
alter table game.citizenships disable trigger citizenships_guard;
update game.citizenships set status = 'citizen' where house_id::text like '00000000-0000-7000-8000-0000007422a_';
alter table game.citizenships enable trigger citizenships_guard;
insert into game.ships (id, world_id, house_id, class_id, docked_city_id)
select ('00000000-0000-7000-8000-0000007422d' || n)::uuid, '01900000-0000-7000-8000-0000007422f0',
  ('00000000-0000-7000-8000-0000007422a' || h)::uuid, 'trireme', ('01900000-0000-7000-8000-0000007422f' || c)::uuid
from (values (1, 1, 1), (2, 1, 1), (3, 1, 1), (4, 1, 1), (5, 4, 2)) s (n, h, c);
alter table game.ships disable trigger ships_guard;
update game.ships set docked_city_id = null where id = '00000000-0000-7000-8000-0000007422d3';
update game.ships set laid_up_at = now() where id = '00000000-0000-7000-8000-0000007422d4';
alter table game.ships enable trigger ships_guard;
alter table game.elections disable trigger elections_guard;
alter table game.offices disable trigger offices_guard;
alter table game.decrees disable trigger decrees_guard;
alter table game.conflicts disable trigger conflicts_guard;
insert into game.elections (id, world_id, city_id, office, candidacy_opens_at, voting_opens_at, voting_closes_at, term_ends_at, tallied_at)
values (md5('office-7422')::uuid, '01900000-0000-7000-8000-0000007422f0', '01900000-0000-7000-8000-0000007422f1', 'archon',
  now() - interval '8 days', now() - interval '4 days', now() - interval '1 day', now() + interval '27 days', now());
insert into game.offices (id, world_id, city_id, office, house_id, election_id, starts_at, ends_at)
select id, world_id, city_id, office, '00000000-0000-7000-8000-0000007422a1', id, voting_closes_at, term_ends_at
from game.elections where id = md5('office-7422')::uuid;
insert into game.decrees (id, world_id, city_id, model, params, office_id, proposed_by, proposed_at, voting_closes_at,
  quorum_bps, status, tallied_at, electorate, votes_for, votes_against)
select md5('decree-7422-' || t)::uuid, '01900000-0000-7000-8000-0000007422f0', '01900000-0000-7000-8000-0000007422f1',
  'conflict_declare', jsonb_build_object('kind', k, 'targetCityId', '01900000-0000-7000-8000-0000007422f' || t),
  md5('office-7422')::uuid, '00000000-0000-7000-8000-0000007422a1', now() - interval '6 days', now() - interval '4 days', 0,
  'adopted', now() - interval '4 days', 0, 0, 0
from (values ('2', 'embargo'), ('3', 'blockade')) d (t, k);
insert into game.conflicts (id, world_id, kind, declaration_decree_id, declaring_city_id, target_city_id, effect_bps, start_day, end_day)
select ('00000000-0000-7000-8000-0000007422e' || t)::uuid, '01900000-0000-7000-8000-0000007422f0', k, md5('decree-7422-' || t)::uuid,
  '01900000-0000-7000-8000-0000007422f1', ('01900000-0000-7000-8000-0000007422f' || t)::uuid, 0, 100, 107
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
create function pg_temp.svc(body text) returns text language sql as $$
  select 'select pg_temp.as_service(' || quote_literal('do $d$ declare c uuid; begin ' || body
    || ' set constraints all immediate; set constraints all deferred; end $d$') || ')'
$$;
-- Contribution de la maison `house` (de sa cité) au conflit `conflict`, de `counted` oboles de galères, puis la galère
-- `ship` engagée pour `value` dans le conflit `engaged`, de la classe `class`.
create function pg_temp.engage(ship integer, value bigint default 4000, counted bigint default 4000, house integer default 1,
  conflict text default '2', engaged text default null, class text default 'trireme') returns text language sql as $$
  select format($s$insert into game.conflict_contributions (world_id, conflict_id, house_id, city_id, side, oboles, galleys_oboles)
      values ('01900000-0000-7000-8000-0000007422f0', %L, %L, %L, %L, 0, %s) returning id into c;
    insert into game.conflict_galleys (conflict_id, ship_id, world_id, house_id, contribution_id, class_id, value_oboles)
      values (%L, %L, '01900000-0000-7000-8000-0000007422f0', %L, c, %L, %s);$s$,
    ('00000000-0000-7000-8000-0000007422e' || conflict)::uuid, ('00000000-0000-7000-8000-0000007422a' || house)::uuid,
    ('01900000-0000-7000-8000-0000007422f' || case when house = 1 then 1 else 2 end)::uuid,
    case when house = 1 then 'declarer' else 'target' end, counted,
    ('00000000-0000-7000-8000-0000007422e' || coalesce(engaged, conflict))::uuid, ('00000000-0000-7000-8000-0000007422d' || ship)::uuid,
    ('00000000-0000-7000-8000-0000007422a' || house)::uuid, class, value)
$$;
-- Départ de la galère `ship` de Kallistè vers Elaia ; ses contrôles différés, qui demandent l'écriture du départ, ne sont
-- pas joués : un départ admis n'est tenté qu'à la fin.
create function pg_temp.sail(ship integer) returns text language sql as $$
  select format($s$select pg_temp.as_service($q$insert into game.voyages (world_id, house_id, ship_id, from_city_id, to_city_id,
      arrives_at) values ('01900000-0000-7000-8000-0000007422f0', '00000000-0000-7000-8000-0000007422a1', %L,
      '01900000-0000-7000-8000-0000007422f1', '01900000-0000-7000-8000-0000007422f2', now() + interval '1 hour')$q$)$s$,
    ('00000000-0000-7000-8000-0000007422d' || ship)::uuid)
$$;

select lives_ok(pg_temp.svc(pg_temp.engage(1)), 'Alice engage sa galère g1, à quai et armée, à la valeur de sa classe');
select is((select galleys_oboles || '=' || value_oboles from game.conflict_contributions where house_id = '00000000-0000-7000-8000-0000007422a1'),
  '4000=4000', 'la galère fait la valeur de la contribution');
select throws_ok(pg_temp.sail(1), '23514', null, 'engagée, g1 ne part pas avant la fin du conflit');
select throws_ok(pg_temp.svc(pg_temp.engage(2, 9007199254740991, 9007199254740991)), '23514', null,
  'le score d''un camp reste un entier sûr : g2, à la plus grande valeur, ne s''y ajoute pas');
select throws_ok(pg_temp.svc(pg_temp.engage(1, 4000, 4000, 1, '3')), '23514', null,
  'g1 ne s''engage pas dans un second conflit en cours');
select throws_ok(pg_temp.svc(pg_temp.engage(5, 4000, 4000, 1)), '23503', null, 'Alice n''engage pas la galère de Dion');
select throws_ok(pg_temp.svc(pg_temp.engage(3)), '23514', null, 'ni une galère en mer');
select throws_ok(pg_temp.svc(pg_temp.engage(4)), '23514', null, 'ni une galère désarmée');
select throws_ok(pg_temp.svc(pg_temp.engage(5, 4000, 4000, 4, '2', '2', 'coaster')), '23514', null, 'ni sous une autre classe que la sienne');
select throws_ok(pg_temp.svc(pg_temp.engage(5, 4000, 100, 4)), '23001', null, 'une contribution vaut ses galères, exactement');
select throws_ok(pg_temp.svc(pg_temp.engage(5, 4000, 4000, 4, '2', '3')), '23001', null,
  'une galère s''engage dans le conflit de sa contribution');
select throws_ok($$update game.conflict_galleys set value_oboles = 1$$, '23001', null, 'un engagement ne change plus');

-- Fini, le conflit rend la galère.
alter table game.conflicts disable trigger conflicts_end_guard;
update game.conflicts set ended_at = now(), ended_day = 101, outcome = 'expired' where id = '00000000-0000-7000-8000-0000007422e2';
alter table game.conflicts enable trigger conflicts_end_guard;
-- Départs en dernier : leurs contrôles différés ne sont pas joués.
select lives_ok(pg_temp.sail(2), 'g2, qui ne l''est pas, part');
select lives_ok(pg_temp.sail(1), 'le conflit fini, g1 repart');
set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-0000007422a1", "role": "authenticated"}';
select throws_ok('select * from game.conflict_galleys', '42501', null,
  'aucun joueur ne lit un engagement en entier (#1327 : le conflit, la galère et la maison des siens seulement)');
reset role;

select * from finish();
rollback;
