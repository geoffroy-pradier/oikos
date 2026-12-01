begin;
select plan(17);

-- Lectures des conflits (6.5, #741), migration 720. Alice a sa maison dans le monde de test, où Kallistè (101) a déclaré
-- un embargo à Elaia (103) ; Zénon a la sienne dans un autre monde, où Érétrie a déclaré un blocus à Chalcis. Tout est
-- posé gardes levées ; la base écrit les camps.
insert into game.worlds (id, slug, name) values ('01900000-0000-7000-8000-0000007413f2', 'monde-7413', 'Autre monde');
insert into game.cities (id, world_id, slug, name) values
  ('01900000-0000-7000-8000-0000007413c1', '01900000-0000-7000-8000-0000007413f2', 'eretria-7413', 'Érétrie'),
  ('01900000-0000-7000-8000-0000007413c2', '01900000-0000-7000-8000-0000007413f2', 'chalcis-7413', 'Chalcis');
insert into auth.users (id, email) values ('00000000-0000-4000-8000-0000007413aa', 'conflict-reads-a@example.test'),
  ('00000000-0000-4000-8000-0000007413af', 'conflict-reads-f@example.test');
insert into game.houses (id, world_id, user_id, name, blazon) values
  ('00000000-0000-7000-8000-0000007413a1', '01900000-0000-7000-8000-000000000001', '00000000-0000-4000-8000-0000007413aa', 'Alcméonides', '{}'),
  ('00000000-0000-7000-8000-0000007413f1', '01900000-0000-7000-8000-0000007413f2', '00000000-0000-4000-8000-0000007413af', 'Zénonides', '{}');
alter table game.elections disable trigger elections_guard;
alter table game.offices disable trigger offices_guard;
alter table game.decrees disable trigger decrees_guard;
alter table game.conflicts disable trigger conflicts_guard;
insert into game.elections (id, world_id, city_id, office, candidacy_opens_at, voting_opens_at, voting_closes_at, term_ends_at, tallied_at)
values ('00000000-0000-7000-8000-00000074130a', '01900000-0000-7000-8000-000000000001', '01900000-0000-7000-8000-000000000101', 'archon',
  now() - interval '8 days', now() - interval '4 days', now() - interval '1 day', now() + interval '27 days', now());
insert into game.offices (id, world_id, city_id, office, house_id, election_id, starts_at, ends_at)
select id, world_id, city_id, office, '00000000-0000-7000-8000-0000007413a1', id, voting_closes_at, term_ends_at
from game.elections where id = '00000000-0000-7000-8000-00000074130a';
insert into game.decrees (id, world_id, city_id, model, params, office_id, proposed_by, proposed_at, voting_closes_at, quorum_bps,
  status, tallied_at, electorate, votes_for, votes_against, applied_at)
select md5('conflict-reads-' || k)::uuid, w::uuid, c::uuid, 'conflict_declare', '{}', '00000000-0000-7000-8000-00000074130a',
  h::uuid, now() - interval '6 days', now() - interval '4 days', 0, 'applied', now() - interval '4 days', 0, 0, 0, now()
from (values ('E', '01900000-0000-7000-8000-000000000001', '01900000-0000-7000-8000-000000000101', '00000000-0000-7000-8000-0000007413a1'),
  ('B', '01900000-0000-7000-8000-0000007413f2', '01900000-0000-7000-8000-0000007413c1', '00000000-0000-7000-8000-0000007413f1'))
  as v (k, w, c, h);
insert into game.conflicts (id, world_id, kind, declaration_decree_id, declaring_city_id, target_city_id, effect_bps, start_day, end_day)
values
  ('00000000-0000-7000-8000-0000007413e1', '01900000-0000-7000-8000-000000000001', 'embargo', md5('conflict-reads-E')::uuid,
   '01900000-0000-7000-8000-000000000101', '01900000-0000-7000-8000-000000000103', 5000, 100, 107),
  ('00000000-0000-7000-8000-0000007413e9', '01900000-0000-7000-8000-0000007413f2', 'blockade', md5('conflict-reads-B')::uuid,
   '01900000-0000-7000-8000-0000007413c1', '01900000-0000-7000-8000-0000007413c2', 0, 100, 107);
alter table game.elections enable trigger elections_guard;
alter table game.offices enable trigger offices_guard;
alter table game.decrees enable trigger decrees_guard;
alter table game.conflicts enable trigger conflicts_guard;

select is(
  (select string_agg(tablename || ':' || policyname || ':' || cmd || ':' || array_to_string(roles, ','), ' ' order by tablename, policyname)
   from pg_policies where schemaname = 'game' and tablename in ('conflicts', 'conflict_sides')),
  'conflict_sides:conflict_sides_read:SELECT:authenticated conflict_sides:service_all:ALL:oikos_service '
    || 'conflicts:conflicts_read:SELECT:authenticated conflicts:service_all:ALL:oikos_service',
  'conflits et camps du monde du joueur en lecture ; aucune écriture pour les joueurs');
select is(
  (select string_agg(table_name || ':' || grantee || ':' || privilege_type, ' ' order by table_name, grantee)
   from information_schema.role_table_grants
   where table_schema = 'public' and grantee in ('anon', 'authenticated') and table_name in ('conflicts', 'conflict_sides')),
  'conflict_sides:authenticated:SELECT conflicts:authenticated:SELECT', 'vues en lecture seule, rien pour un visiteur anonyme');

-- Alice.
set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-0000007413aa", "role": "authenticated"}';
select is((select string_agg(kind || ':' || right(declaring_city_id::text, 3) || ':' || right(target_city_id::text, 3) || ':'
     || effect_bps || ':' || start_day || '-' || end_day || ':' || (ended_at is null), ' ')
   from public.conflicts where id::text like '00000000-0000-7000-8000-0000007413%'),
  'embargo:101:103:5000:100-107:true', 'Alice lit le conflit de son monde, son genre, ses cités, son effet et ses jours');
select is((select string_agg(side || ':' || right(city_id::text, 3), ' ' order by side)
   from public.conflict_sides where conflict_id = '00000000-0000-7000-8000-0000007413e1'),
  'declarer:101 target:103', 'et ses camps');
select is((select count(*) from game.conflicts where id = '00000000-0000-7000-8000-0000007413e9'), 0::bigint,
  'un conflit d''un autre monde est invisible, même dans la table');
select is((select count(*) from public.conflict_sides where world_id = '01900000-0000-7000-8000-0000007413f2'), 0::bigint,
  'et ses camps aussi');
select throws_ok($$insert into game.conflicts (world_id, kind, declaration_decree_id, declaring_city_id, target_city_id, effect_bps,
  start_day, end_day) values ('01900000-0000-7000-8000-000000000001', 'blockade', md5('conflict-reads-E')::uuid,
  '01900000-0000-7000-8000-000000000103', '01900000-0000-7000-8000-000000000101', 0, 100, 107)$$,
  '42501', null, 'un joueur ne déclare pas de conflit sans décret');
select throws_ok($$update game.conflicts set ended_at = now(), ended_day = 101, outcome = 'expired'$$, '42501', null,
  'ni n''y met fin');
select throws_ok($$insert into game.conflict_sides (conflict_id, world_id, city_id, side) values ('00000000-0000-7000-8000-0000007413e1',
  '01900000-0000-7000-8000-000000000001', '01900000-0000-7000-8000-000000000104', 'target')$$, '42501', null, 'ni n''ajoute une cité à un camp');
select throws_ok($$delete from game.conflict_sides$$, '42501', null, 'ni n''en retire une');
select throws_ok($$update public.conflicts set effect_bps = 0$$, '42501', null, 'ni n''écrit par la vue');

-- Zénon, puis un visiteur anonyme.
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-0000007413af", "role": "authenticated"}';
select is((select string_agg(kind, ' ') from public.conflicts where id::text like '00000000-0000-7000-8000-0000007413%'),
  'blockade', 'Zénon, d''un autre monde, ne lit que le conflit du sien');
select is((select string_agg(right(city_id::text, 3), ' ' order by side) from public.conflict_sides
   where conflict_id::text like '00000000-0000-7000-8000-0000007413%'), '3c1 3c2', 'et ses camps seulement');
reset role;
set local role anon;
select throws_ok('select * from public.conflicts', '42501', null, 'un visiteur anonyme ne lit aucun conflit');
select throws_ok('select * from public.conflict_sides', '42501', null, 'ni aucun camp');
reset role;
select ok(not has_function_privilege('authenticated', 'game.guard_conflict()', 'execute')
  and not has_function_privilege('authenticated', 'game.guard_conflict_end()', 'execute')
  and not has_function_privilege('authenticated', 'game.write_conflict_sides()', 'execute'), 'aucune garde exécutable par un joueur');
select ok(not has_function_privilege('authenticated', 'game.opposing_conflict(uuid, uuid)', 'execute')
  and not has_function_privilege('authenticated', 'game.conflict_obstacle(uuid, uuid, uuid, uuid)', 'execute')
  and not has_function_privilege('anon', 'game.conflict_camps(uuid, uuid, uuid)', 'execute'), 'ni aucune fonction des conflits');

select * from finish();
rollback;
