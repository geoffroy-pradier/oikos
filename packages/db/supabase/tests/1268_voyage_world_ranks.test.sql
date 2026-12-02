begin;
select plan(18);

-- Jeu d'essai (#1268) : Alice a trois caboteurs (5, 6, 7) à Kallistè (101) ; Bob a une maison sans navire. Un second
-- monde a une cité, la maison de Carol et son caboteur (8). Les départs sont écrits comme l'API les écrit.
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-000001268aaa', 'rangs-alice@example.test'),
  ('00000000-0000-4000-8000-000001268aab', 'rangs-bob@example.test'),
  ('00000000-0000-4000-8000-000001268aac', 'rangs-carol@example.test');
insert into game.worlds (id, slug, name) values ('01900000-0000-7000-8000-0000012680f2', 'rangs-1268', 'Autre monde');
insert into game.cities (id, world_id, slug, name) values
  ('01900000-0000-7000-8000-000001268101', '01900000-0000-7000-8000-0000012680f2', 'kalliste', 'Kallistè'),
  ('01900000-0000-7000-8000-000001268103', '01900000-0000-7000-8000-0000012680f2', 'elaia', 'Elaia');
insert into game.houses (id, world_id, user_id, name, blazon) values
  ('00000000-0000-7000-8000-000001268a01', '01900000-0000-7000-8000-000000000001', '00000000-0000-4000-8000-000001268aaa', 'Alcméonides', '{}'),
  ('00000000-0000-7000-8000-000001268b01', '01900000-0000-7000-8000-000000000001', '00000000-0000-4000-8000-000001268aab', 'Philaïdes', '{}'),
  ('00000000-0000-7000-8000-000001268c01', '01900000-0000-7000-8000-0000012680f2', '00000000-0000-4000-8000-000001268aac', 'Bacchiades', '{}');
insert into game.ships (id, world_id, house_id, class_id, docked_city_id)
select ('00000000-0000-7000-8000-000001268a0' || n)::uuid, '01900000-0000-7000-8000-000000000001',
       '00000000-0000-7000-8000-000001268a01', 'coaster', '01900000-0000-7000-8000-000000000101'
from generate_series(5, 7) n;
insert into game.ships (id, world_id, house_id, class_id, docked_city_id) values
  ('00000000-0000-7000-8000-000001268a08', '01900000-0000-7000-8000-0000012680f2', '00000000-0000-7000-8000-000001268c01',
   'coaster', '01900000-0000-7000-8000-000001268101');

create function pg_temp.as_service(statement text) returns void language plpgsql as $$
begin
  perform set_config('role', 'oikos_service', true);
  execute statement;
  perform set_config('role', 'none', true);
end $$;
create function pg_temp.as_player(who text, query text) returns text language plpgsql as $$
declare
  result text;
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', who, 'role', 'authenticated')::text, true);
  execute query into result;
  perform set_config('role', 'none', true);
  return result;
end $$;
create function pg_temp.rank(ship integer) returns integer language sql as
  $$select world_rank from game.voyages where ship_id = ('00000000-0000-7000-8000-000001268a0' || ship)::uuid$$;
-- Plus grand rang du monde de la graine avant les départs : d'autres voyages ont pu y partir.
create temp table before_ranks as
  select coalesce(max(world_rank), 0) as top from game.voyages where world_id = '01900000-0000-7000-8000-000000000001';

select col_not_null('game', 'voyages', 'world_rank', 'chaque voyage a un rang');
select col_hasnt_default('game', 'voyages', 'world_rank', 'le rang ne vient pas d''un défaut, mais de la base');
select has_index('game', 'voyages', 'voyages_world_rank_idx', array['world_id', 'world_rank'],
  'un index porte le rang dans son monde');
select index_is_unique('game', 'voyages', 'voyages_world_rank_idx', 'un rang est unique dans son monde');

-- Trois départs d'une même commande, puis un quatrième : rangés à la suite, dans l'ordre d'insertion.
select lives_ok($$select pg_temp.as_service($q$
  insert into game.voyages (world_id, house_id, ship_id, from_city_id, to_city_id, arrives_at)
  select '01900000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000001268a01', s.id,
         '01900000-0000-7000-8000-000000000101', '01900000-0000-7000-8000-000000000103', now() + interval '1 hour'
  from game.ships s where s.id in ('00000000-0000-7000-8000-000001268a05', '00000000-0000-7000-8000-000001268a06')
  order by s.id$q$)$$, 'le service fait partir deux voyages sans donner de rang');
select is(array[pg_temp.rank(5), pg_temp.rank(6)], array[(select top from before_ranks) + 1, (select top from before_ranks) + 2],
  'deux départs d''une même commande prennent les deux rangs suivants du monde, dans l''ordre');
select throws_ok($$select pg_temp.as_service($q$
  insert into game.voyages (world_id, house_id, ship_id, from_city_id, to_city_id, arrives_at, world_rank)
  values ('01900000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000001268a01', '00000000-0000-7000-8000-000001268a07',
          '01900000-0000-7000-8000-000000000101', '01900000-0000-7000-8000-000000000103', now() + interval '1 hour', 1)$q$)$$,
  '42501', null, 'le service ne choisit pas le rang');
-- Le propriétaire, qui le pourrait, voit son rang remplacé par celui que la base impose.
insert into game.voyages (world_id, house_id, ship_id, from_city_id, to_city_id, arrives_at, world_rank)
values ('01900000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000001268a01', '00000000-0000-7000-8000-000001268a07',
        '01900000-0000-7000-8000-000000000101', '01900000-0000-7000-8000-000000000103', now() + interval '1 hour', 1);
select is(pg_temp.rank(7), (select top from before_ranks) + 3, 'un rang donné à l''insertion est remplacé par le suivant du monde');

-- L'autre monde a ses propres rangs, à partir de 1.
select lives_ok($$select pg_temp.as_service($q$
  insert into game.voyages (world_id, house_id, ship_id, from_city_id, to_city_id, arrives_at)
  values ('01900000-0000-7000-8000-0000012680f2', '00000000-0000-7000-8000-000001268c01', '00000000-0000-7000-8000-000001268a08',
          '01900000-0000-7000-8000-000001268101', '01900000-0000-7000-8000-000001268103', now() + interval '1 hour')$q$)$$,
  'un départ dans l''autre monde');
select is(pg_temp.rank(8), 1, 'le premier voyage d''un monde a le rang 1, quels que soient les autres mondes');

-- Un rang posé ne change plus, ni par le service, ni par le propriétaire.
select throws_ok($$select pg_temp.as_service($q$update game.voyages set world_rank = world_rank + 100
  where ship_id = '00000000-0000-7000-8000-000001268a05'$q$)$$,
  '42501', null, 'le service ne réécrit pas un rang');
select throws_ok($$update game.voyages set world_rank = world_rank + 100
  where ship_id = '00000000-0000-7000-8000-000001268a05'$$,
  '23001', 'a voyage rank is immutable', 'la base refuse de changer un rang');

-- Les joueurs ne lisent pas le rang, ni le leur ni celui d'un autre, et ne l'écrivent pas.
select ok(not has_column_privilege('authenticated', 'game.voyages', 'world_rank', 'select'),
  'authenticated n''a aucun droit de lecture sur le rang');
select throws_ok($$select pg_temp.as_player('00000000-0000-4000-8000-000001268aaa',
  'select max(world_rank)::text from game.voyages')$$, '42501', null, 'Alice ne lit pas le rang de ses voyages');
select throws_ok($$select pg_temp.as_player('00000000-0000-4000-8000-000001268aab',
  'select max(world_rank)::text from game.voyages')$$, '42501', null, 'Bob ne lit pas le rang des voyages d''Alice');
select is(pg_temp.as_player('00000000-0000-4000-8000-000001268aab',
  'select count(*)::text from game.voyages'), '0', 'Bob ne voit aucun voyage d''Alice');
select throws_ok($$select pg_temp.as_player('00000000-0000-4000-8000-000001268aaa',
  'update game.voyages set world_rank = 1 returning 1::text')$$, '42501', null, 'Alice n''écrit pas un rang');
select ok(not exists (select 1 from information_schema.columns
                      where table_schema = 'public' and table_name = 'my_voyages' and column_name = 'world_rank'),
  'la vue des voyages du joueur ne montre pas le rang');

select * from finish();
rollback;
