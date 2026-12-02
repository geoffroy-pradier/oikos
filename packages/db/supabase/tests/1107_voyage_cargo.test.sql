begin;
select plan(11);

-- Une cargaison entière, chargée puis perdue ou déchargée (#1107). Jeu d'essai : Alice a quatre navires à Kallistè
-- (101), du blé et de l'huile à Kallistè, et des stocks vides à Elaia (103). Les écritures sont celles de l'API et du
-- moteur, sous le rôle de service.
insert into auth.users (id, email) values ('00000000-0000-4000-8000-000001107aaa', 'cargaison-alice@example.test');
insert into game.houses (id, world_id, user_id, name, blazon) values
  ('00000000-0000-7000-8000-000001107a01', '01900000-0000-7000-8000-000000000001', '00000000-0000-4000-8000-000001107aaa', 'Alcméonides', '{}');
insert into game.ships (id, world_id, house_id, class_id, docked_city_id)
select ('00000000-0000-7000-8000-000001107a0' || n)::uuid, '01900000-0000-7000-8000-000000000001',
       '00000000-0000-7000-8000-000001107a01', 'coaster', '01900000-0000-7000-8000-000000000101'
from generate_series(5, 8) n;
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
create function pg_temp.out_of_transit(n integer, good text, quantity integer, stock text default null) returns text
language sql as $$
  select format($s$select pg_temp.as_service($q$insert into game.stock_ledger
    (world_id, good_id, quantity, from_system, to_inventory_id, to_system, kind, voyage_id)
    values ('01900000-0000-7000-8000-000000000001', %L, %s, 'in_transit', %L, %L, %L, %L)$q$)$s$,
    good, quantity, stock::uuid, case when stock is null then 'lost_at_sea' end,
    case when stock is null then 'voyage.loss' else 'voyage.arrival' end, pg_temp.voyage(n))
$$;
-- Arrivée d'un voyage à son échéance, navire à quai à Elaia, puis les mouvements donnés.
create function pg_temp.arrival(n integer, movements text) returns text language sql as $$
  select format($s$select pg_temp.as_service($q$
    update game.voyages set arrived_at = arrives_at where id = %L;
    update game.ships set docked_city_id = '01900000-0000-7000-8000-000000000103' where id = %L$q$); %s$s$,
    pg_temp.voyage(n), pg_temp.ship(n), movements)
$$;

select ok(not exists (select 1 from pg_roles r where r.rolname in ('anon', 'authenticated', 'oikos_service', 'service_role')
  and has_function_privilege(r.oid, 'game.check_voyage_cargo_loaded()', 'execute')), 'personne n''exécute le contrôle du chargement');

-- Départs à une milliseconde, à risque plein, chargés de blé et d'huile.
select lives_ok($$select pg_temp.settled(pg_temp.depart(5, 10000, '1 millisecond', $v$('wheat', 10), ('oil', 5)$v$)
  || ';' || pg_temp.depart(6, 10000, '1 millisecond', $v$('wheat', 10), ('oil', 5)$v$))$$,
  'deux navires d''Alice prennent la mer à risque plein, chargés de blé et d''huile');
do $$ begin perform pg_sleep(0.01); end $$;

-- Toute la cargaison ou rien, refusé à l'instruction même : aucun contrôle différé ne reste à forcer entre deux
-- écritures (sans validation ici, l'ancien contrôle différé laissait passer les deux).
select ok((select not tgdeferrable and tgconstraint = 0 from pg_trigger where tgname = 'stock_ledger_voyage_guard'),
  'les sorties de in_transit sont contrôlées par un déclencheur non différable');
select is((select count(*) from pg_trigger where tgname = 'stock_ledger_voyage_loss'), 0::bigint,
  'plus de contrôle différé de la perte à forcer');
select throws_ok(pg_temp.arrival(5, pg_temp.out_of_transit(5, 'wheat', 10) || ';'
  || pg_temp.out_of_transit(5, 'oil', 5, '00000000-0000-7000-8000-000001107e02')), '23001', 'a voyage loses all its cargo or none',
  'le blé perdu, l''huile ne se décharge pas : refusé à l''instruction');
select throws_ok(pg_temp.arrival(5, pg_temp.out_of_transit(5, 'wheat', 10, '00000000-0000-7000-8000-000001107e01') || ';'
  || pg_temp.out_of_transit(5, 'oil', 5)), '23001', 'a voyage loses all its cargo or none',
  'le blé déchargé, l''huile ne se perd pas : refusé dans l''autre ordre aussi');
select lives_ok($$select pg_temp.settled(pg_temp.arrival(5, pg_temp.out_of_transit(5, 'wheat', 10) || ';' || pg_temp.out_of_transit(5, 'oil', 5)))$$,
  'toute la cargaison perdue : cohérent à la validation');
select lives_ok($$select pg_temp.settled(pg_temp.arrival(6, pg_temp.out_of_transit(6, 'wheat', 10, '00000000-0000-7000-8000-000001107e01')
  || ';' || pg_temp.out_of_transit(6, 'oil', 5, '00000000-0000-7000-8000-000001107e02')))$$,
  'toute la cargaison déchargée : cohérent à la validation');

-- Chaque ligne de cargaison a son chargement, même si le contrôle du voyage a été forcé avant elle.
select is((select tgdeferrable and tginitdeferred and tgconstraint <> 0 from pg_trigger where tgname = 'voyage_cargo_loaded'), true,
  'le chargement de chaque ligne de cargaison est contrôlé à la validation');
select throws_ok($$select pg_temp.settled(pg_temp.depart(7, 0, '1 hour', $v$('wheat', 10)$v$,
  $a$set constraints game.voyages_settled immediate;
  insert into game.voyage_cargo (voyage_id, world_id, good_id, quantity)
  values (pg_temp.voyage(7), '01900000-0000-7000-8000-000000000001', 'oil', 5)$a$))$$,
  '23001', 'a voyage loads all its cargo', 'pas de cargaison fantôme ajoutée après le contrôle forcé du voyage');
set constraints all deferred;
select throws_ok($$select pg_temp.as_service($q$set constraints game.voyage_cargo_loaded immediate;
  insert into game.voyages (world_id, house_id, ship_id, from_city_id, to_city_id, arrives_at)
  values ('01900000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000001107a01', pg_temp.ship(8),
          '01900000-0000-7000-8000-000000000101', '01900000-0000-7000-8000-000000000103', now() + interval '1 hour');
  insert into game.voyage_cargo (voyage_id, world_id, good_id, quantity)
  values (pg_temp.voyage(8), '01900000-0000-7000-8000-000000000001', 'wheat', 10)$q$)$$,
  '23001', 'a voyage loads all its cargo', 'forcé, ce contrôle refuse la ligne avant son chargement : rien ne passe');
set constraints all deferred;

select * from finish();
rollback;
