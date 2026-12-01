begin;
select plan(31);

-- Jeu d'essai : Alice a un caboteur (5) et trois galères (6, 7, 8) à Kallistè (101), une galère (4) à Ampelos (104), 30 blés
-- à Kallistè et un stock de blé à Elaia (103) ; Bob a une galère (9) à Kallistè. Départs et arrivées sont écrits ici comme l'API et le moteur
-- les écrivent (#740) : le caboteur part avec deux galères d'escorte, vers Elaia.
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-000000740aaa', 'escorte-alice@example.test'),
  ('00000000-0000-4000-8000-000000740aab', 'escorte-bob@example.test');
insert into game.houses (id, world_id, user_id, name, blazon) values
  ('00000000-0000-7000-8000-000000740a01', '01900000-0000-7000-8000-000000000001', '00000000-0000-4000-8000-000000740aaa', 'Alcméonides', '{}'),
  ('00000000-0000-7000-8000-000000740b01', '01900000-0000-7000-8000-000000000001', '00000000-0000-4000-8000-000000740aab', 'Philaïdes', '{}');
insert into game.ships (id, world_id, house_id, class_id, docked_city_id)
select ('00000000-0000-7000-8000-000000740a0' || n)::uuid, '01900000-0000-7000-8000-000000000001',
       case n when 9 then '00000000-0000-7000-8000-000000740b01'::uuid else '00000000-0000-7000-8000-000000740a01'::uuid end,
       case n when 5 then 'coaster' else 'galley' end,
       case n when 4 then '01900000-0000-7000-8000-000000000104'::uuid else '01900000-0000-7000-8000-000000000101'::uuid end
from generate_series(4, 9) n;
insert into game.inventories (id, world_id, house_id, city_id, good_id) values
  ('00000000-0000-7000-8000-000000740c01', '01900000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000740a01', '01900000-0000-7000-8000-000000000101', 'wheat'),
  ('00000000-0000-7000-8000-000000740e01', '01900000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000740a01', '01900000-0000-7000-8000-000000000103', 'wheat');
insert into game.stock_ledger (world_id, good_id, quantity, from_system, to_inventory_id, kind) values
  ('01900000-0000-7000-8000-000000000001', 'wheat', 30, 'production', '00000000-0000-7000-8000-000000740c01', 'test');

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
  $$select ('00000000-0000-7000-8000-000000740a0' || n)::uuid$$;
create function pg_temp.voyage(n integer) returns uuid language sql as
  $$select id from game.voyages where ship_id = pg_temp.ship(n)$$;
grant execute on function pg_temp.ship(integer), pg_temp.voyage(integer) to oikos_service, authenticated;
-- Départ du caboteur 5 vers Elaia avec ses 30 blés, comme le fait `voyage.depart`.
create function pg_temp.lead() returns text language sql as $$
  select $q$insert into game.voyages (world_id, house_id, ship_id, from_city_id, to_city_id, arrives_at, loss_risk_bps)
    values ('01900000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000740a01', pg_temp.ship(5),
            '01900000-0000-7000-8000-000000000101', '01900000-0000-7000-8000-000000000103', now() + interval '1 millisecond', 150);
  insert into game.voyage_cargo (voyage_id, world_id, good_id, quantity)
    values (pg_temp.voyage(5), '01900000-0000-7000-8000-000000000001', 'wheat', 30);
  insert into game.stock_ledger (world_id, good_id, quantity, from_inventory_id, to_system, kind, voyage_id)
    values ('01900000-0000-7000-8000-000000000001', 'wheat', 30, '00000000-0000-7000-8000-000000740c01', 'in_transit',
            'voyage.departure', pg_temp.voyage(5));
  update game.ships set docked_city_id = null where id = pg_temp.ship(5);$q$
$$;
-- Départ d'une galère qui escorte le voyage donné, avec les écarts donnés (maison, cité d'arrivée, arrivée prévue).
create function pg_temp.escort(ship integer, escorted uuid, house text default '00000000-0000-7000-8000-000000740a01',
  to_city text default '01900000-0000-7000-8000-000000000103', late text default '0') returns text language sql as $$
  select format($q$insert into game.voyages (world_id, house_id, ship_id, from_city_id, to_city_id, arrives_at, escorted_voyage_id)
    select '01900000-0000-7000-8000-000000000001', %L, %L, '01900000-0000-7000-8000-000000000101', %L,
           (select arrives_at from game.voyages where ship_id = pg_temp.ship(5)) + interval '%s millisecond', %L;
    update game.ships set docked_city_id = null where id = %L;$q$,
    house, ('00000000-0000-7000-8000-000000740a0' || ship)::uuid, to_city, late, escorted,
    ('00000000-0000-7000-8000-000000740a0' || ship)::uuid)
$$;

select col_is_null('game', 'voyages', 'escorted_voyage_id', 'un voyage n''escorte rien par défaut (code précédent)');
select fk_ok('game', 'voyages', array['escorted_voyage_id', 'world_id'], 'game', 'voyages', array['id', 'world_id'],
  'une escorte désigne un voyage de son monde');

-- Départ du convoi : les écarts sont refusés, chacun dans sa propre tentative.
select lives_ok($$select pg_temp.as_service(pg_temp.lead())$$, 'le caboteur d''Alice part avec 30 blés');
select throws_ok($$select pg_temp.as_service(pg_temp.escort(6, '00000000-0000-7000-8000-000000000000'))$$,
  '23503', null, 'une escorte n''escorte pas un voyage inconnu');
select throws_ok($$select pg_temp.as_service(pg_temp.escort(6, pg_temp.voyage(5), late => '1'))$$,
  '23001', 'an escort sails with the voyage it escorts', 'une escorte arrive en même temps que le voyage escorté');
select throws_ok($$select pg_temp.as_service(pg_temp.escort(6, pg_temp.voyage(5), to_city => '01900000-0000-7000-8000-000000000102'))$$,
  '23001', 'an escort sails with the voyage it escorts', 'vers la même cité');
select throws_ok($$select pg_temp.as_service(pg_temp.escort(9, pg_temp.voyage(5), house => '00000000-0000-7000-8000-000000740b01'))$$,
  '23001', 'an escort sails with the voyage it escorts', 'la galère de Bob n''escorte pas le caboteur d''Alice');
select throws_ok($$select pg_temp.as_service($q$insert into game.voyages (world_id, house_id, ship_id, from_city_id, to_city_id, arrives_at, escorted_voyage_id)
  select world_id, house_id, pg_temp.ship(4), '01900000-0000-7000-8000-000000000104', to_city_id, arrives_at, id
  from game.voyages where id = pg_temp.voyage(5)$q$)$$,
  '23001', 'an escort sails with the voyage it escorts', 'la galère à quai à Ampelos n''escorte pas un départ de Kallistè vers Elaia');
select lives_ok($$select pg_temp.settled($s$select pg_temp.as_service(pg_temp.escort(6, pg_temp.voyage(5)) || pg_temp.escort(7, pg_temp.voyage(5)))$s$)$$,
  'deux galères d''Alice partent avec lui : cohérent à la validation');
-- Un voyage parti dans une transaction précédente : son départ est antidaté d'une heure, gardes levées le temps de
-- le réécrire, dans la tentative même (rien n'en reste).
create function pg_temp.backdated_escort() returns void language plpgsql as $$
begin
  alter table game.voyages disable trigger voyages_guard;
  update game.voyages set departed_at = departed_at - interval '1 hour' where id = pg_temp.voyage(5);
  set constraints all immediate;
  set constraints all deferred;
  alter table game.voyages enable trigger voyages_guard;
  perform pg_temp.as_service(pg_temp.escort(8, pg_temp.voyage(5)));
end $$;
select throws_ok($$select pg_temp.backdated_escort()$$,
  '23001', 'an escort sails with the voyage it escorts', 'une galère n''escorte pas un voyage parti dans une transaction précédente');
select throws_ok($$select pg_temp.as_service(pg_temp.escort(8, pg_temp.voyage(6)))$$,
  '23001', 'an escort escorts a leading voyage', 'une galère n''escorte pas une autre escorte');
select throws_ok($$select pg_temp.as_service($q$insert into game.voyage_cargo (voyage_id, world_id, good_id, quantity)
  values (pg_temp.voyage(6), '01900000-0000-7000-8000-000000000001', 'wheat', 1)$q$)$$,
  '23001', 'an escort carries no cargo', 'une escorte ne porte aucune cargaison');
select is(array(select escorted_voyage_id from game.voyages where house_id = '00000000-0000-7000-8000-000000740a01' order by ship_id),
  array[null, pg_temp.voyage(5), pg_temp.voyage(5)], 'chaque escorte désigne le voyage du caboteur');
select is((select count(*) from game.ships where docked_city_id is null), 3::bigint, 'les trois navires du convoi sont en mer');
select throws_ok($$update game.voyages set escorted_voyage_id = null where id = pg_temp.voyage(6)$$,
  '23001', 'voyage identity is immutable', 'une escorte ne quitte pas son convoi, même écrit par le propriétaire');
select throws_ok($$update game.voyages set escorted_voyage_id = pg_temp.voyage(5) where id = pg_temp.voyage(5)$$,
  '23001', 'voyage identity is immutable', 'et un voyage de tête ne devient pas une escorte');
select throws_ok($$select pg_temp.as_service($q$update game.voyages set escorted_voyage_id = null where id = pg_temp.voyage(6)$q$)$$,
  '42501', null, 'le service n''a pas le droit de le récrire');
do $$ begin perform pg_sleep(0.01); end $$;

-- Arrivée : tout le convoi au même instant, ou rien.
create function pg_temp.arrival(ships integer[], unload boolean default true) returns text language sql as $$
  select format($q$update game.voyages set arrived_at = arrives_at where ship_id = any(%L::uuid[]);
    update game.ships set docked_city_id = '01900000-0000-7000-8000-000000000103' where id = any(%L::uuid[]);$q$,
    array(select pg_temp.ship(n) from unnest(ships) n), array(select pg_temp.ship(n) from unnest(ships) n))
  || case when unload then $q$insert into game.stock_ledger (world_id, good_id, quantity, from_system, to_inventory_id, kind, voyage_id)
    values ('01900000-0000-7000-8000-000000000001', 'wheat', 30, 'in_transit', '00000000-0000-7000-8000-000000740e01',
            'voyage.arrival', pg_temp.voyage(5));$q$ else '' end
$$;
select throws_ok($$select pg_temp.settled($s$select pg_temp.as_service(pg_temp.arrival(array[5]))$s$)$$,
  '23001', 'a convoy arrives together', 'le caboteur n''arrive pas sans ses escortes');
select throws_ok($$select pg_temp.settled($s$select pg_temp.as_service(pg_temp.arrival(array[5, 6]))$s$)$$,
  '23001', 'a convoy arrives together', 'ni avec une seule de ses deux galères');
select throws_ok($$select pg_temp.settled($s$select pg_temp.as_service(pg_temp.arrival(array[6, 7], false))$s$)$$,
  '23001', 'a convoy arrives together', 'et les galères n''arrivent pas sans lui');
select lives_ok($$select pg_temp.settled($s$select pg_temp.as_service(pg_temp.arrival(array[5, 6, 7]))$s$)$$,
  'tout le convoi arrive à Elaia au même instant, le blé déchargé');
select is((select count(*) from game.ships where docked_city_id = '01900000-0000-7000-8000-000000000103'), 3::bigint,
  'les trois navires sont à quai à Elaia');
select is((select quantity from game.inventories where id = '00000000-0000-7000-8000-000000740e01'), 30::bigint,
  'le blé du caboteur est dans le stock d''Elaia');

-- Convoi désuni : une galère restée à Kallistè ne se rattache pas au voyage arrivé, même contrôlé aussitôt.
select throws_ok($$select pg_temp.settled($s$select pg_temp.as_service(pg_temp.escort(8, pg_temp.voyage(5)))$s$)$$,
  '23001', 'an escort sails with a voyage at sea', 'une galère n''escorte pas un voyage déjà arrivé');
-- Garde d'insertion levée : le contrôle différé refuse encore une escorte en mer d'un voyage arrivé.
create function pg_temp.unguarded_escort() returns void language plpgsql as $$
begin
  alter table game.voyages disable trigger voyages_guard;
  perform pg_temp.settled(pg_temp.escort(8, pg_temp.voyage(5)));
  alter table game.voyages enable trigger voyages_guard;
end $$;
select throws_ok($$select pg_temp.unguarded_escort()$$,
  '23001', 'a convoy arrives together', 'le contrôle différé refuse une escorte en mer d''un voyage arrivé');
select is((select count(*) from game.voyages where ship_id = pg_temp.ship(8)), 0::bigint, 'la galère 8 n''a jamais pris la mer');

-- Lecture et écriture : Alice lit le voyage qu'escortent ses galères, Bob ne lit ni n'écrit rien de tout cela.
set local role anon;
select throws_ok('select escorted_voyage_id from game.voyages', '42501', null, 'anon ne lit aucune escorte');
set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-000000740aaa", "role": "authenticated"}';
select results_eq($$select escorted_voyage_id from game.voyages order by ship_id$$,
  $$values (null::uuid), (pg_temp.voyage(5)), (pg_temp.voyage(5))$$, 'Alice lit le voyage qu''escortent ses galères');
select throws_ok($$update game.voyages set escorted_voyage_id = null$$, '42501', null, 'mais ne le change pas');
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-000000740aab", "role": "authenticated"}';
select is((select count(*) from game.voyages where escorted_voyage_id is not null), 0::bigint,
  'Bob ne lit aucune escorte d''Alice');
select throws_ok($$insert into game.voyages (world_id, house_id, ship_id, from_city_id, to_city_id, arrives_at, escorted_voyage_id)
  values ('01900000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000740b01', '00000000-0000-7000-8000-000000740a09',
          '01900000-0000-7000-8000-000000000101', '01900000-0000-7000-8000-000000000103', now() + interval '1 hour', null)$$,
  '42501', null, 'il ne fait partir aucune galère lui-même');
reset role;

select * from finish();
rollback;
