begin;
select plan(11);

-- Effets des conflits (6.5, 5.6, #741), migration 710. Kallistè (101) déclare un embargo à Elaia (103), majoré de 50 %, et
-- Ampelos (104) une guerre de course à Halos (105). Alice a une maison métèque d'Elaia, Bruno une maison de Kallistè.
-- Le service lit les taux ; l'assertion se fait au nom du propriétaire : le service n'exécute pas pgTAP.
insert into auth.users (id, email)
select ('00000000-0000-4000-8000-0000007412a' || n)::uuid, 'conflict-effects-' || n || '@example.test' from unnest(array['1', '2']) n;
insert into game.houses (id, world_id, user_id, name, blazon) values
  ('00000000-0000-7000-8000-0000007412a1', '01900000-0000-7000-8000-000000000001', '00000000-0000-4000-8000-0000007412a1', 'Alcméonides', '{}'),
  ('00000000-0000-7000-8000-0000007412a2', '01900000-0000-7000-8000-000000000001', '00000000-0000-4000-8000-0000007412a2', 'Bouzyges', '{}');
insert into game.citizenships (house_id, city_id, status) values
  ('00000000-0000-7000-8000-0000007412a1', '01900000-0000-7000-8000-000000000103', 'metic'),
  ('00000000-0000-7000-8000-0000007412a2', '01900000-0000-7000-8000-000000000101', 'metic');
alter table game.elections disable trigger elections_guard;
alter table game.offices disable trigger offices_guard;
insert into game.elections (id, world_id, city_id, office, candidacy_opens_at, voting_opens_at, voting_closes_at, term_ends_at, tallied_at)
values (md5('office-7412')::uuid, '01900000-0000-7000-8000-000000000001', '01900000-0000-7000-8000-000000000101', 'archon',
  now() - interval '8 days', now() - interval '4 days', now() - interval '1 day', now() + interval '27 days', now());
insert into game.offices (id, world_id, city_id, office, house_id, election_id, starts_at, ends_at)
select id, world_id, city_id, office, '00000000-0000-7000-8000-0000007412a2', id, voting_closes_at, term_ends_at
from game.elections where id = md5('office-7412')::uuid;
alter table game.elections enable trigger elections_guard;
alter table game.offices enable trigger offices_guard;
-- Déclarations adoptées puis conflits, gardes levées : la base écrit les camps.
alter table game.decrees disable trigger decrees_guard;
insert into game.decrees (id, world_id, city_id, model, params, office_id, proposed_by, proposed_at, voting_closes_at,
  quorum_bps, status, tallied_at, electorate, votes_for, votes_against)
select md5('decree-7412-' || d.city)::uuid, '01900000-0000-7000-8000-000000000001', ('01900000-0000-7000-8000-000000000' || d.city)::uuid,
  'conflict_declare', jsonb_build_object('kind', d.kind, 'targetCityId', '01900000-0000-7000-8000-000000000' || d.target),
  md5('office-7412')::uuid, '00000000-0000-7000-8000-0000007412a2', now() - interval '6 days', now() - interval '4 days', 0,
  'adopted', now() - interval '4 days', 0, 0, 0
from (values ('101', '103', 'embargo'), ('104', '105', 'privateering')) d (city, target, kind);
alter table game.decrees enable trigger decrees_guard;
alter table game.conflicts disable trigger conflicts_guard;
insert into game.conflicts (id, world_id, kind, declaration_decree_id, declaring_city_id, target_city_id, effect_bps, start_day, end_day)
select md5('conflict-7412-' || d.city)::uuid, '01900000-0000-7000-8000-000000000001', d.kind, md5('decree-7412-' || d.city)::uuid,
  ('01900000-0000-7000-8000-000000000' || d.city)::uuid, ('01900000-0000-7000-8000-000000000' || d.target)::uuid, d.effect, 100, 107
from (values ('101', '103', 'embargo', 5000), ('104', '105', 'privateering', 4000)) d (city, target, kind, effect);
alter table game.conflicts enable trigger conflicts_guard;

create function pg_temp.as_service(query text) returns text language plpgsql as $$
declare
  seen text;
begin
  perform set_config('role', 'oikos_service', true);
  execute query into seen;
  perform set_config('role', 'none', true);
  return seen;
end $$;
-- Coefficient du droit de port de chaque port pour la maison, sous des règles dont Kallistè est à `kalliste` points.
create function pg_temp.coefficients(house text, kalliste integer default 10000) returns text language sql as $$
  select pg_temp.as_service(format($q$select string_agg(right(city_id::text, 3) || ':' || port_dues_coefficient_bps, ' ' order by city_id)
    from game.city_rates('01900000-0000-7000-8000-000000000001', %L, %L)
    where right(city_id::text, 3) in ('101', '103', '104', '105')$q$,
    jsonb_build_object('ships', jsonb_build_object('portDues', jsonb_build_object('cityCoefficientBps', jsonb_build_object('kalliste', kalliste)))),
    ('00000000-0000-7000-8000-0000007412a' || house)::uuid))
$$;
create function pg_temp.opposing(city text, other text) returns text language sql as $$
  select pg_temp.as_service(format($q$select kind || ':' || effect_bps || ':' || side from game.opposing_conflict(%L, %L)$q$,
    ('01900000-0000-7000-8000-000000000' || city)::uuid, ('01900000-0000-7000-8000-000000000' || other)::uuid))
$$;

select is(pg_temp.opposing('101', '103'), 'embargo:5000:declarer', 'Kallistè déclare l''embargo à Elaia');
select is(pg_temp.opposing('103', '101'), 'embargo:5000:target', 'Elaia en est la cible');
select is(pg_temp.opposing('105', '104'), 'privateering:4000:target', 'Halos subit la guerre de course d''Ampelos');
select is(pg_temp.opposing('101', '104'), null, 'Kallistè et Ampelos ne sont pas opposées');

-- Embargo : majoré pour une maison du camp visé, dans un port du camp déclarant seulement, arrondi au point supérieur.
select is(pg_temp.coefficients('1'), '101:15000 103:10000 104:10000 105:10000',
  'la maison d''Alice, d''Elaia, paie à Kallistè le droit majoré de moitié, ailleurs le droit ordinaire');
select is(pg_temp.coefficients('2'), '101:10000 103:10000 104:10000 105:10000',
  'la maison de Bruno, de Kallistè, ne paie aucune majoration, ni à Elaia');
select is(pg_temp.coefficients('1', 1), '101:2 103:10000 104:10000 105:10000', 'un coefficient de 1 majoré de moitié est arrondi à 2');
select is(pg_temp.coefficients('1', 0), '101:0 103:10000 104:10000 105:10000', 'un droit nul le reste');
select is(pg_temp.coefficients('1', 100000), '101:150000 103:10000 104:10000 105:10000', 'au plus fort coefficient, sans débordement');
select is(pg_temp.as_service($q$select count(*)::text from game.city_rates('01900000-0000-7000-8000-000000000001', '{}',
             '00000000-0000-7000-8000-0000007412a2') r
           join game.city_rates('01900000-0000-7000-8000-000000000001', '{}') s
             using (city_id, market_tax_rate_bps, port_dues_coefficient_bps)$q$),
  (select count(*)::text from game.cities where world_id = '01900000-0000-7000-8000-000000000001'),
  'hors de tout embargo, les taux sont ceux de `game.city_rates`, cité par cité');

-- Fini, l'embargo n'a plus d'effet.
alter table game.conflicts disable trigger conflicts_end_guard;
update game.conflicts set ended_at = now(), ended_day = 101, outcome = 'expired' where id = md5('conflict-7412-101')::uuid;
alter table game.conflicts enable trigger conflicts_end_guard;
select is(pg_temp.coefficients('1'), '101:10000 103:10000 104:10000 105:10000', 'un embargo fini ne majore plus rien');

select * from finish();
rollback;
