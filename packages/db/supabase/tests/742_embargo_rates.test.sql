begin;
select plan(5);

-- Majoration de l'embargo lue par la feuille de départ (6.5, 5.6, #742), migration 1330. Kallistè (101) déclare un
-- embargo de 50 % à Elaia (103), posé gardes levées. Alice a une maison métèque d'Elaia, Bruno une maison de Kallistè.
insert into auth.users (id, email)
select ('00000000-0000-4000-8000-0000007425a' || n)::uuid, 'embargo-rates-' || n || '@example.test' from unnest(array['1', '2']) n;
insert into game.houses (id, world_id, user_id, name, blazon) values
  ('00000000-0000-7000-8000-0000007425a1', '01900000-0000-7000-8000-000000000001', '00000000-0000-4000-8000-0000007425a1', 'Alcméonides', '{}'),
  ('00000000-0000-7000-8000-0000007425a2', '01900000-0000-7000-8000-000000000001', '00000000-0000-4000-8000-0000007425a2', 'Bouzyges', '{}');
insert into game.citizenships (house_id, city_id) values
  ('00000000-0000-7000-8000-0000007425a1', '01900000-0000-7000-8000-000000000103'),
  ('00000000-0000-7000-8000-0000007425a2', '01900000-0000-7000-8000-000000000101');
insert into config.versions (id, payload) values (md5('config-7425')::uuid,
  '{"clock": {"dailyCloseHour": 4, "timezone": "Europe/Paris", "seasonDays": 7}}');
insert into config.activations (version_id, activate_at) values (md5('config-7425')::uuid, now());
alter table game.elections disable trigger elections_guard;
alter table game.offices disable trigger offices_guard;
alter table game.decrees disable trigger decrees_guard;
alter table game.conflicts disable trigger conflicts_guard;
insert into game.elections (id, world_id, city_id, office, candidacy_opens_at, voting_opens_at, voting_closes_at, term_ends_at, tallied_at)
values (md5('office-7425')::uuid, '01900000-0000-7000-8000-000000000001', '01900000-0000-7000-8000-000000000101', 'archon',
  now() - interval '8 days', now() - interval '4 days', now() - interval '1 day', now() + interval '27 days', now());
insert into game.offices (id, world_id, city_id, office, house_id, election_id, starts_at, ends_at)
select id, world_id, city_id, office, '00000000-0000-7000-8000-0000007425a2', id, voting_closes_at, term_ends_at
from game.elections where id = md5('office-7425')::uuid;
insert into game.decrees (id, world_id, city_id, model, params, office_id, proposed_by, proposed_at, voting_closes_at,
  quorum_bps, status, tallied_at, electorate, votes_for, votes_against)
values (md5('decree-7425')::uuid, '01900000-0000-7000-8000-000000000001', '01900000-0000-7000-8000-000000000101', 'conflict_declare',
  '{}', md5('office-7425')::uuid, '00000000-0000-7000-8000-0000007425a2', now() - interval '6 days', now() - interval '4 days', 0,
  'adopted', now() - interval '4 days', 0, 0, 0), (md5('decree-7425-p')::uuid, '01900000-0000-7000-8000-000000000001',
  '01900000-0000-7000-8000-000000000104', 'conflict_declare', '{}', md5('office-7425')::uuid, '00000000-0000-7000-8000-0000007425a2',
  now() - interval '6 days', now() - interval '4 days', 0, 'adopted', now() - interval '4 days', 0, 0, 0);
insert into game.conflicts (id, world_id, kind, declaration_decree_id, declaring_city_id, target_city_id, effect_bps, start_day, end_day)
values ('00000000-0000-7000-8000-0000007425e1', '01900000-0000-7000-8000-000000000001', 'embargo', md5('decree-7425')::uuid,
  '01900000-0000-7000-8000-000000000101', '01900000-0000-7000-8000-000000000103', 5000, 100, 107),
  -- Ampelos (104) mène une guerre de course contre Elaia : aucune majoration du droit de port.
  ('00000000-0000-7000-8000-0000007425e2', '01900000-0000-7000-8000-000000000001', 'privateering', md5('decree-7425-p')::uuid,
  '01900000-0000-7000-8000-000000000104', '01900000-0000-7000-8000-000000000103', 4000, 100, 107);
alter table game.elections enable trigger elections_guard;
alter table game.offices enable trigger offices_guard;
alter table game.decrees enable trigger decrees_guard;
alter table game.conflicts enable trigger conflicts_guard;

-- Majoration de chaque port des cités 101 à 105, lue par le joueur `user`.
create function pg_temp.embargo(user_id text) returns text language plpgsql as $$
declare
  seen text;
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', user_id, 'role', 'authenticated')::text, true);
  select string_agg(right(city_id::text, 3) || ':' || port_dues_embargo_bps, ' ' order by city_id) into seen
  from public.city_rates where city_id::text like '01900000-0000-7000-8000-00000000010_';
  perform set_config('role', 'none', true);
  return seen;
end $$;

select is(pg_temp.embargo('00000000-0000-4000-8000-0000007425a1'), '101:5000 103:0 104:0 105:0',
  'Alice, d''Elaia, lit la majoration de l''embargo dans le port de Kallistè, et là seulement, pas la guerre de course d''Ampelos');
select is(pg_temp.embargo('00000000-0000-4000-8000-0000007425a2'), '101:0 103:0 104:0 105:0',
  'Bruno, de Kallistè, ne lit aucune majoration, ni à Elaia');
select is(pg_temp.embargo('00000000-0000-4000-8000-0000007425ff'), null, 'un joueur sans maison ne lit aucune cité');
alter table game.conflicts disable trigger conflicts_end_guard;
update game.conflicts set ended_at = now(), ended_day = 101, outcome = 'expired' where id = '00000000-0000-7000-8000-0000007425e1';
alter table game.conflicts enable trigger conflicts_end_guard;
select is(pg_temp.embargo('00000000-0000-4000-8000-0000007425a1'), '101:0 103:0 104:0 105:0', 'fini, l''embargo ne majore plus rien');
set local role anon;
select throws_ok('select * from public.city_rates', '42501', null, 'un visiteur anonyme ne lit rien');
reset role;

select * from finish();
rollback;
