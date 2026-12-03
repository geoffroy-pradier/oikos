begin;
select plan(13);

-- Voyage escorté lu dans `my_voyages` (#1152). Jeu d'essai : Alice a un caboteur (5) et une galère (6) à Kallistè (101)
-- et 30 blés ; Bob a une maison et une galère (7) à Kallistè. Le caboteur d'Alice part vers Elaia (103) escorté par sa
-- galère, écrit ici comme l'API l'écrit (#740).
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-000001152aaa', 'escorte-lue-alice@example.test'),
  ('00000000-0000-4000-8000-000001152aab', 'escorte-lue-bob@example.test');
insert into game.houses (id, world_id, user_id, name, blazon) values
  ('00000000-0000-7000-8000-000001152a01', '01900000-0000-7000-8000-000000000001', '00000000-0000-4000-8000-000001152aaa', 'Alcméonides', '{}'),
  ('00000000-0000-7000-8000-000001152b01', '01900000-0000-7000-8000-000000000001', '00000000-0000-4000-8000-000001152aab', 'Philaïdes', '{}');
insert into game.ships (id, world_id, house_id, class_id, docked_city_id)
select ('00000000-0000-7000-8000-000001152a0' || n)::uuid, '01900000-0000-7000-8000-000000000001',
       case n when 7 then '00000000-0000-7000-8000-000001152b01'::uuid else '00000000-0000-7000-8000-000001152a01'::uuid end,
       case n when 5 then 'coaster' else 'galley' end, '01900000-0000-7000-8000-000000000101'
from generate_series(5, 7) n;
insert into game.inventories (id, world_id, house_id, city_id, good_id) values
  ('00000000-0000-7000-8000-000001152c01', '01900000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000001152a01', '01900000-0000-7000-8000-000000000101', 'wheat');
insert into game.stock_ledger (world_id, good_id, quantity, from_system, to_inventory_id, kind) values
  ('01900000-0000-7000-8000-000000000001', 'wheat', 30, 'production', '00000000-0000-7000-8000-000001152c01', 'test');

create function pg_temp.as_service(statement text) returns void language plpgsql as $$
begin
  perform set_config('role', 'oikos_service', true);
  execute statement;
  perform set_config('role', 'none', true);
end $$;
create function pg_temp.settled(statement text) returns void language plpgsql as $$
begin
  execute statement;
  set constraints all immediate;
  set constraints all deferred;
end $$;
create function pg_temp.ship(n integer) returns uuid language sql as
  $$select ('00000000-0000-7000-8000-000001152a0' || n)::uuid$$;
create function pg_temp.voyage(n integer) returns uuid language sql as
  $$select id from game.voyages where ship_id = pg_temp.ship(n)$$;
grant execute on function pg_temp.ship(integer), pg_temp.voyage(integer) to oikos_service, authenticated;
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

select is((select column_name::text from information_schema.columns
           where table_schema = 'public' and table_name = 'my_voyages' order by ordinal_position desc limit 1),
  'escorted_voyage_id', 'le voyage escorté est la dernière colonne de my_voyages, après l''issue (ADR 0006)');
select ok((select 'security_invoker=true' = any(c.reloptions) from pg_class c
           where c.oid = 'public.my_voyages'::regclass),
  'my_voyages s''exécute au nom du joueur : la règle par ligne des voyages s''y applique');

select lives_ok($$select pg_temp.settled($s$select pg_temp.as_service($q$
  insert into game.voyages (world_id, house_id, ship_id, from_city_id, to_city_id, arrives_at, loss_risk_bps)
    values ('01900000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000001152a01', pg_temp.ship(5),
            '01900000-0000-7000-8000-000000000101', '01900000-0000-7000-8000-000000000103', now() + interval '1 hour', 0);
  insert into game.voyage_cargo (voyage_id, world_id, good_id, quantity)
    values (pg_temp.voyage(5), '01900000-0000-7000-8000-000000000001', 'wheat', 30);
  insert into game.stock_ledger (world_id, good_id, quantity, from_inventory_id, to_system, kind, voyage_id)
    values ('01900000-0000-7000-8000-000000000001', 'wheat', 30, '00000000-0000-7000-8000-000001152c01', 'in_transit',
            'voyage.departure', pg_temp.voyage(5));
  insert into game.voyages (world_id, house_id, ship_id, from_city_id, to_city_id, arrives_at, escorted_voyage_id)
    select world_id, house_id, pg_temp.ship(6), from_city_id, to_city_id, arrives_at, id
    from game.voyages where ship_id = pg_temp.ship(5);
  update game.ships set docked_city_id = null where id in (pg_temp.ship(5), pg_temp.ship(6))$q$)$s$)$$,
  'le caboteur d''Alice part escorté par sa galère');

-- Alice lit, pour chacun de ses voyages, celui qu'il escorte.
select is(pg_temp.as_player('00000000-0000-4000-8000-000001152aaa',
  'select escorted_voyage_id::text from public.my_voyages where ship_id = pg_temp.ship(6)'),
  pg_temp.voyage(5)::text, 'Alice lit que le voyage de sa galère escorte celui de son caboteur');
select is(pg_temp.as_player('00000000-0000-4000-8000-000001152aaa',
  'select coalesce(escorted_voyage_id::text, ''aucun'') from public.my_voyages where ship_id = pg_temp.ship(5)'),
  'aucun', 'le voyage escorté n''escorte rien');
select is(pg_temp.as_player('00000000-0000-4000-8000-000001152aaa',
  'select count(*)::text from public.my_voyages'), '2', 'Alice lit ses deux voyages, et seulement eux');

-- Bob ne lit rien de ce convoi, ni par la vue, ni dans la table.
select is(pg_temp.as_player('00000000-0000-4000-8000-000001152aab',
  'select count(*)::text from public.my_voyages'), '0', 'Bob ne lit aucun voyage d''Alice dans my_voyages');
select is(pg_temp.as_player('00000000-0000-4000-8000-000001152aab',
  'select count(*)::text from game.voyages where escorted_voyage_id is not null'), '0',
  'ni l''escorte dans la table des voyages');
-- Ni Bob ni Alice n'écrivent l'escorte d'un voyage.
select throws_ok($$select pg_temp.as_player('00000000-0000-4000-8000-000001152aab',
  'update game.voyages set escorted_voyage_id = null returning 1')$$, '42501', null,
  'Bob n''écrit aucune escorte');
select throws_ok($$select pg_temp.as_player('00000000-0000-4000-8000-000001152aaa',
  'update game.voyages set escorted_voyage_id = null where ship_id = pg_temp.ship(6) returning 1')$$, '42501', null,
  'Alice ne détache pas sa galère de son convoi');
select throws_ok($$select pg_temp.as_player('00000000-0000-4000-8000-000001152aab',
  format('insert into game.voyages (world_id, house_id, ship_id, from_city_id, to_city_id, arrives_at, escorted_voyage_id)
          values (%L, %L, %L, %L, %L, now() + interval ''1 hour'', %L) returning 1',
         '01900000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000001152b01',
         '00000000-0000-7000-8000-000001152a07', '01900000-0000-7000-8000-000000000101',
         '01900000-0000-7000-8000-000000000103', pg_temp.voyage(5)))$$, '42501', null,
  'Bob ne fait pas escorter le caboteur d''Alice par sa galère');
select throws_ok($$select pg_temp.as_player('00000000-0000-4000-8000-000001152aab',
  'update public.my_voyages set escorted_voyage_id = null returning 1')$$, '42501', null,
  'la vue ne s''écrit pas');
set local role anon;
select throws_ok('select escorted_voyage_id from public.my_voyages', '42501', null, 'anon ne lit pas my_voyages');
reset role;

select * from finish();
rollback;
