begin;
select plan(15);

-- Gardes des voyages, chacune refusant ce qu'aucune autre ne refuse (#1107). Jeu d'essai : Alice a six navires à
-- Kallistè (101), du blé et de l'huile à Kallistè, et des stocks vides à Elaia (103) ; Bob a une maison ; un autre
-- monde existe. Les écritures sont celles de l'API et du moteur, sous le rôle de service ; quelques-unes, refusées, le
-- sont même au propriétaire de la table.
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-000001107aaa', 'gardes-alice@example.test'),
  ('00000000-0000-4000-8000-000001107aab', 'gardes-bob@example.test');
insert into game.worlds (id, slug, name) values ('01900000-0000-7000-8000-000001107f00', 'gardes-ailleurs', 'Ailleurs');
insert into game.houses (id, world_id, user_id, name, blazon) values
  ('00000000-0000-7000-8000-000001107a01', '01900000-0000-7000-8000-000000000001', '00000000-0000-4000-8000-000001107aaa', 'Alcméonides', '{}'),
  ('00000000-0000-7000-8000-000001107b01', '01900000-0000-7000-8000-000000000001', '00000000-0000-4000-8000-000001107aab', 'Philaïdes', '{}');
insert into game.ships (id, world_id, house_id, class_id, docked_city_id)
select ('00000000-0000-7000-8000-000001107a0' || n)::uuid, '01900000-0000-7000-8000-000000000001',
       '00000000-0000-7000-8000-000001107a01', 'coaster', '01900000-0000-7000-8000-000000000101'
from generate_series(4, 9) n;
-- Stocks : c1 blé et c2 huile à Kallistè, e1 blé et e2 huile à Elaia.
insert into game.inventories (id, world_id, house_id, city_id, good_id) values
  ('00000000-0000-7000-8000-000001107c01', '01900000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000001107a01', '01900000-0000-7000-8000-000000000101', 'wheat'),
  ('00000000-0000-7000-8000-000001107c02', '01900000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000001107a01', '01900000-0000-7000-8000-000000000101', 'oil'),
  ('00000000-0000-7000-8000-000001107e01', '01900000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000001107a01', '01900000-0000-7000-8000-000000000103', 'wheat'),
  ('00000000-0000-7000-8000-000001107e02', '01900000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000001107a01', '01900000-0000-7000-8000-000000000103', 'oil');
insert into game.stock_ledger (world_id, good_id, quantity, from_system, to_inventory_id, kind) values
  ('01900000-0000-7000-8000-000000000001', 'wheat', 100, 'production', '00000000-0000-7000-8000-000001107c01', 'test'),
  ('01900000-0000-7000-8000-000000000001', 'oil', 50, 'production', '00000000-0000-7000-8000-000001107c02', 'test');

create function pg_temp.as_service(statement text) returns void language plpgsql as $$
begin
  perform set_config('role', 'oikos_service', true);
  execute statement;
  perform set_config('role', 'none', true);
end $$;
-- Exécute une instruction puis valide les contrôles différés ; un refus annule l'instruction avec lui.
create function pg_temp.settled(statement text) returns void language plpgsql as $$
begin
  execute statement;
  set constraints all immediate;
  set constraints all deferred;
end $$;
create function pg_temp.ship(n integer) returns uuid language sql as $$select ('00000000-0000-7000-8000-000001107a0' || n)::uuid$$;
create function pg_temp.voyage(n integer) returns uuid language sql as
  $$select id from game.voyages where ship_id = pg_temp.ship(n) order by departed_at desc limit 1$$;
grant execute on function pg_temp.ship(integer), pg_temp.voyage(integer) to oikos_service;
-- Départ d'un navire d'Alice de Kallistè vers Elaia, avec son risque et sa cargaison chargée (biens et quantités) ; le
-- navire quitte le quai, puis `after` s'exécute dans la même transaction.
create function pg_temp.depart(n integer, risk integer, due interval, cargo text, after text default 'select 1') returns text
language sql as $$
  select format($s$select pg_temp.as_service($q$
    insert into game.voyages (world_id, house_id, ship_id, from_city_id, to_city_id, arrives_at, loss_risk_bps)
    values ('01900000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000001107a01', %L,
            '01900000-0000-7000-8000-000000000101', '01900000-0000-7000-8000-000000000103', now() + %L::interval, %s);
    insert into game.voyage_cargo (voyage_id, world_id, good_id, quantity)
    select pg_temp.voyage(%s), '01900000-0000-7000-8000-000000000001', c.good, c.quantity
    from (values %s) c (good, quantity);
    insert into game.stock_ledger (world_id, good_id, quantity, from_inventory_id, to_system, kind, voyage_id)
    select c.world_id, c.good_id, c.quantity, i.id, 'in_transit', 'voyage.departure', c.voyage_id
    from game.voyage_cargo c join game.inventories i on i.good_id = c.good_id
      and i.city_id = '01900000-0000-7000-8000-000000000101' and i.house_id = '00000000-0000-7000-8000-000001107a01'
    where c.voyage_id = pg_temp.voyage(%s);
    update game.ships set docked_city_id = null where id = %L;
    %s$q$)$s$,
    pg_temp.ship(n), due, risk, n, cargo, n, pg_temp.ship(n), after)
$$;
-- Sortie de `in_transit` d'un bien d'un voyage : vers `lost_at_sea`, ou vers le stock donné.
create function pg_temp.out_of_transit(n integer, good text, quantity integer, stock text default null,
  world text default '01900000-0000-7000-8000-000000000001') returns text
language sql as $$
  select format($s$select pg_temp.as_service($q$insert into game.stock_ledger
    (world_id, good_id, quantity, from_system, to_inventory_id, to_system, kind, voyage_id)
    values (%L, %L, %s, 'in_transit', %L, %L, %L, %L)$q$)$s$,
    world, good, quantity, stock::uuid, case when stock is null then 'lost_at_sea' end,
    case when stock is null then 'voyage.loss' else 'voyage.arrival' end, pg_temp.voyage(n))
$$;
-- Arrivée d'un voyage à son échéance, navire à quai à Elaia, puis les mouvements donnés.
create function pg_temp.arrival(n integer, movements text) returns text language sql as $$
  select format($s$select pg_temp.as_service($q$
    update game.voyages set arrived_at = arrives_at where id = %L;
    update game.ships set docked_city_id = '01900000-0000-7000-8000-000000000103' where id = %L$q$); %s$s$,
    pg_temp.voyage(n), pg_temp.ship(n), movements)
$$;

-- Départs à une milliseconde : 6 à risque plein, chargé de blé ; 9 sur lest.
select lives_ok($$select pg_temp.settled(pg_temp.depart(6, 10000, '1 millisecond', $v$('wheat', 10)$v$) || $s$;
  select pg_temp.as_service($q$insert into game.voyages (world_id, house_id, ship_id, from_city_id, to_city_id, arrives_at)
  values ('01900000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000001107a01', pg_temp.ship(9),
          '01900000-0000-7000-8000-000000000101', '01900000-0000-7000-8000-000000000103', now() + interval '1 millisecond');
  update game.ships set docked_city_id = null where id = pg_temp.ship(9)$q$)$s$)$$,
  'deux navires d''Alice prennent la mer, l''un chargé de blé à risque plein, l''autre sur lest');
do $$ begin perform pg_sleep(0.01); end $$;
select throws_ok(pg_temp.arrival(6, pg_temp.out_of_transit(6, 'wheat', 10, null, '01900000-0000-7000-8000-000001107f00')), '23503',
  'insert or update on table "stock_ledger" violates foreign key constraint "stock_ledger_voyage_same_world"',
  'une perte est écrite dans le monde de son voyage');

-- Bornes du voyage, monde de sa cargaison.
select throws_ok($$select pg_temp.as_service($q$insert into game.voyages (world_id, house_id, ship_id, from_city_id, to_city_id, arrives_at)
  values ('01900000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000001107a01', pg_temp.ship(8),
          '01900000-0000-7000-8000-000000000101', '01900000-0000-7000-8000-000000000103', now())$q$)$$,
  '23514', 'new row for relation "voyages" violates check constraint "voyages_arrives_after_departure"',
  'un voyage n''arrive pas à l''instant de son départ');
select throws_ok($$select pg_temp.as_service($q$insert into game.voyages (world_id, house_id, ship_id, from_city_id, to_city_id, arrives_at, loss_risk_bps)
  values ('01900000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000001107a01', pg_temp.ship(8),
          '01900000-0000-7000-8000-000000000101', '01900000-0000-7000-8000-000000000103', now() + interval '1 hour', -1)$q$)$$,
  '23514', 'new row for relation "voyages" violates check constraint "voyages_loss_risk_bps_range"', 'ni avec un risque négatif');
select throws_ok($$select pg_temp.as_service($q$
  insert into game.voyages (world_id, house_id, ship_id, from_city_id, to_city_id, arrives_at)
  values ('01900000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000001107a01', pg_temp.ship(8),
          '01900000-0000-7000-8000-000000000101', '01900000-0000-7000-8000-000000000103', now() + interval '1 hour');
  insert into game.voyage_cargo (voyage_id, world_id, good_id, quantity)
  values (pg_temp.voyage(8), '01900000-0000-7000-8000-000001107f00', 'wheat', 10)$q$)$$,
  '23503', 'insert or update on table "voyage_cargo" violates foreign key constraint "voyage_cargo_voyage_same_world"',
  'la cargaison est écrite dans le monde de son voyage');
-- L'identité d'un voyage en mer ne change pas, même écrite par le propriétaire : la garde répond avant la clé étrangère.
select lives_ok($$select pg_temp.settled(pg_temp.depart(7, 0, '1 hour', $v$('wheat', 10)$v$))$$, 'un quatrième navire prend la mer');
select throws_ok($$update game.voyages set arrives_at = arrives_at + interval '1 hour' where id = pg_temp.voyage(7)$$,
  '23001', 'voyage identity is immutable', 'un voyage ne change pas d''arrivée prévue');
select throws_ok($$update game.voyages set ship_id = pg_temp.ship(8) where id = pg_temp.voyage(7)$$,
  '23001', 'voyage identity is immutable', 'ni de navire');
select throws_ok($$update game.voyages set house_id = '00000000-0000-7000-8000-000001107b01' where id = pg_temp.voyage(7)$$,
  '23001', 'voyage identity is immutable', 'ni de maison');
select throws_ok('truncate game.voyages cascade', '23001', 'game.voyages is append-only', 'les voyages ne se vident pas');
select throws_ok('truncate game.voyage_cargo', '23001', 'game.voyage_cargo is append-only', 'ni leur cargaison');

-- Un voyage parti dans une transaction antérieure (écrit ici hors déclencheurs, comme le laisse sa validation) ne
-- charge plus rien : ni ligne de cargaison, ni mouvement vers in_transit.
set local session_replication_role = replica;
insert into game.voyages (world_id, house_id, ship_id, from_city_id, to_city_id, departed_at, arrives_at, world_rank)
select '01900000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000001107a01', pg_temp.ship(4),
       '01900000-0000-7000-8000-000000000101', '01900000-0000-7000-8000-000000000103', now() - interval '1 hour',
       now() + interval '1 hour', (select max(world_rank) + 1 from game.voyages where world_id = '01900000-0000-7000-8000-000000000001');
insert into game.voyage_cargo (voyage_id, world_id, good_id, quantity)
values (pg_temp.voyage(4), '01900000-0000-7000-8000-000000000001', 'wheat', 10);
insert into game.stock_ledger (world_id, good_id, quantity, from_inventory_id, to_system, kind, voyage_id)
values ('01900000-0000-7000-8000-000000000001', 'wheat', 10, '00000000-0000-7000-8000-000001107c01', 'in_transit', 'voyage.departure', pg_temp.voyage(4));
update game.ships set docked_city_id = null where id = pg_temp.ship(4);
set local session_replication_role = origin;
select throws_ok($$select pg_temp.as_service($q$insert into game.voyage_cargo (voyage_id, world_id, good_id, quantity)
  values (pg_temp.voyage(4), '01900000-0000-7000-8000-000000000001', 'oil', 5)$q$)$$,
  '23001', 'a voyage is loaded when it departs', 'en mer depuis une autre transaction, un voyage ne prend pas de cargaison');
select throws_ok($$select pg_temp.as_service($q$insert into game.stock_ledger (world_id, good_id, quantity, from_inventory_id, to_system, kind, voyage_id)
  values ('01900000-0000-7000-8000-000000000001', 'wheat', 10, '00000000-0000-7000-8000-000001107c01', 'in_transit', 'voyage.departure', pg_temp.voyage(4))$q$)$$,
  '23001', 'a voyage is loaded when it departs', 'ni ne charge de nouveau');

-- Arrivé puis reparti de la cité d'arrivée dans la même transaction : le voyage arrivé admet son navire en mer.
select lives_ok($$select pg_temp.settled(pg_temp.arrival(9, '') || $s$;select pg_temp.as_service($q$
  insert into game.voyages (world_id, house_id, ship_id, from_city_id, to_city_id, arrives_at)
  values ('01900000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000001107a01', pg_temp.ship(9),
          '01900000-0000-7000-8000-000000000103', '01900000-0000-7000-8000-000000000101', now() + interval '1 hour');
  update game.ships set docked_city_id = null where id = pg_temp.ship(9)$q$)$s$)$$,
  'un navire arrivé repart aussitôt : cohérent à la validation');
select is((select count(*) from game.voyages where ship_id = pg_temp.ship(9) and arrived_at is null), 1::bigint, 'il est de nouveau en mer');

select * from finish();
rollback;
