begin;
select plan(22);

-- Jeu d'essai : un monde à lui, Pella et Dion. Alice (a) tient la banque, 5 000 oboles au coffre ; Bob (b) a deux navires
-- et 100 olives à Pella. Bob emprunte 1 000 oboles (100 de prime) sur le voyage de chaque navire vers Dion, chargé de 10
-- olives, comme l'écrit `voyage.depart` (#731), et 1 000 sur 10 olives. Les prêts sont reculés pour être échus.
create temporary table k (name text primary key, id uuid);
insert into k values ('world', '01900000-0000-7000-8000-0000000731f1'), ('pella', '01900000-0000-7000-8000-0000000731c2'),
  ('dion', '01900000-0000-7000-8000-0000000731c3'), ('a', '00000000-0000-7000-8000-0000000731a2'),
  ('b', '00000000-0000-7000-8000-0000000731b2'), ('ship1', '00000000-0000-7000-8000-0000000731e1'),
  ('ship2', '00000000-0000-7000-8000-0000000731e2');
create function pg_temp.k(n text) returns uuid language sql stable as $$ select id from k where name = n $$;
insert into game.worlds (id, slug, name) values (pg_temp.k('world'), 'maritime-731', 'Maritime');
insert into game.cities (id, world_id, slug, name)
values (pg_temp.k('pella'), pg_temp.k('world'), 'p731', 'Pella'), (pg_temp.k('dion'), pg_temp.k('world'), 'd731', 'Dion');
insert into auth.users (id, email) select ('00000000-0000-4000-8000-0000000731b' || n)::uuid, 'maritime-731-' || n || '@example.test'
from unnest(array['a', 'b']) n;
insert into game.houses (id, world_id, user_id, name, blazon)
select pg_temp.k(n), pg_temp.k('world'), ('00000000-0000-4000-8000-0000000731b' || n)::uuid, 'Maison ' || n, '{}'
from unnest(array['a', 'b']) n;
insert into game.citizenships (house_id, city_id) select pg_temp.k(n), pg_temp.k('pella') from unnest(array['a', 'b']) n;
insert into game.accounts (world_id, kind, house_id) select pg_temp.k('world'), 'house', pg_temp.k(n) from unnest(array['a', 'b']) n;
insert into config.versions (id, payload) values ('00000000-0000-7000-8000-00000000c731',
  '{"clock": {"tickMinutes": 10, "dailyCloseHour": 4, "timezone": "Europe/Paris", "seasonDays": 7}}');
insert into config.activations (version_id, activate_at) values ('00000000-0000-7000-8000-00000000c731', now());
insert into game.banks (world_id, city_id, house_id, name, deposit_rate_bps, loan_rate_bps, charter_fee)
values (pg_temp.k('world'), pg_temp.k('pella'), pg_temp.k('a'), 'Trapeza Alkmaion', 0, 0, 0);
insert into k select 'bank', id from game.banks where house_id = pg_temp.k('a');
insert into k select 'vault', id from game.accounts where bank_id = pg_temp.k('bank');
insert into k select 'treasury_' || n, a.id from game.accounts a, unnest(array['a', 'b']) n where a.house_id = pg_temp.k(n);
insert into k select 'faucet', id from game.accounts where world_id = pg_temp.k('world') and system_key = 'faucet_starting_grant';
insert into game.ships (id, world_id, house_id, class_id, docked_city_id)
select pg_temp.k(s), pg_temp.k('world'), pg_temp.k('b'), 'coaster', pg_temp.k('pella') from unnest(array['ship1', 'ship2']) s;
insert into game.inventories (world_id, house_id, city_id, good_id)
select pg_temp.k('world'), pg_temp.k('b'), pg_temp.k(c), 'olives' from unnest(array['pella', 'dion']) c;
insert into k select 'olives_' || c.name, i.id from game.inventories i join k c on c.id = i.city_id where i.house_id = pg_temp.k('b');
insert into game.stock_ledger (world_id, good_id, quantity, from_system, to_inventory_id, kind)
values (pg_temp.k('world'), 'olives', 100, 'production', pg_temp.k('olives_pella'), 'test');
-- `amount` oboles d'un compte à l'autre, par une écriture `kind` (méta : la banque) ; rend l'écriture.
create function pg_temp.move(kind text, src uuid, dst uuid, amount bigint) returns uuid language plpgsql as $$
declare entry uuid;
begin
  insert into game.ledger_entries (world_id, kind, meta) values (pg_temp.k('world'), kind, jsonb_build_object('bankId', pg_temp.k('bank')))
  returning id into entry;
  insert into game.ledger_lines (entry_id, account_id, amount) values (entry, dst, amount), (entry, src, -amount);
  return entry;
end $$;
create function pg_temp.close_at(d int) returns timestamptz language sql as $$
  select min(t) from generate_series((date '1970-01-01' + d - 1)::timestamp at time zone 'UTC',
    (date '1970-01-01' + d + 2)::timestamp at time zone 'UTC', interval '15 minutes') t where game.game_day_at(t) >= d
$$;
do $$
declare offer uuid; voyage uuid; ship text; d int := game.game_day_at(now());
begin
  perform pg_temp.move('test.seed', pg_temp.k('faucet'), pg_temp.k('treasury_a'), 5000);
  perform pg_temp.move('bank.capital_in', pg_temp.k('treasury_a'), pg_temp.k('vault'), 5000);
  foreach ship in array array['ship1', 'ship2', 'stock'] loop
    insert into game.bank_loan_offers (world_id, bank_id, borrower_house_id, principal, rate_bps, term_days, collateral_kind,
      collateral_city_id, collateral_ship_id, collateral_to_city_id, collateral_good_id, collateral_quantity)
    select pg_temp.k('world'), pg_temp.k('bank'), pg_temp.k('b'), 1000, 36500, 10, case when s then 'stock' else 'voyage' end,
      pg_temp.k('pella'), pg_temp.k(ship), case when not s then pg_temp.k('dion') end, case when s then 'olives' end,
      case when s then 10 end
    from (select ship = 'stock' as s) x returning id into offer;
    voyage := null;
    if ship <> 'stock' then
      insert into game.voyages (world_id, house_id, ship_id, from_city_id, to_city_id, arrives_at, loss_risk_bps)
      values (pg_temp.k('world'), pg_temp.k('b'), pg_temp.k(ship), pg_temp.k('pella'), pg_temp.k('dion'),
              now() + interval '1 millisecond', 5000) returning id into voyage;
      insert into game.voyage_cargo (voyage_id, world_id, good_id, quantity) values (voyage, pg_temp.k('world'), 'olives', 10);
      insert into game.stock_ledger (world_id, good_id, quantity, from_inventory_id, to_system, kind, voyage_id)
      values (pg_temp.k('world'), 'olives', 10, pg_temp.k('olives_pella'), 'in_transit', 'voyage.departure', voyage);
      update game.ships set docked_city_id = null where id = pg_temp.k(ship);
    end if;
    insert into game.loans (world_id, lender, borrower_house_id, principal, rate_bps, term_days, interest, borrowed_day,
      due_day, due_at, disbursement_entry_id, bank_id, offer_id, voyage_id)
    values (pg_temp.k('world'), 'bank', pg_temp.k('b'), 1000, 36500, 10, 100, d, d + 10, pg_temp.close_at(d + 10),
      pg_temp.move('bank.loan_disburse', pg_temp.k('vault'), pg_temp.k('treasury_b'), 1000), pg_temp.k('bank'), offer, voyage);
    insert into k values (ship || '_loan', (select id from game.loans where offer_id = offer));
  end loop;
  set constraints all immediate;
  set constraints all deferred;
end $$;
-- Échus depuis trois jours, gardes levées, et la trésorerie de Bob vidée : rien n'empêche plus un défaut ordinaire.
set local session_replication_role = replica;
update game.loans set borrowed_day = borrowed_day - 13, due_day = due_day - 13,
  due_at = pg_temp.close_at(game.game_day_at(now()) - 3), created_at = now() - interval '14 days' where world_id = pg_temp.k('world');
set local session_replication_role = origin;
select pg_temp.move('test.drain', pg_temp.k('treasury_b'), pg_temp.k('faucet'), 3000);

create function pg_temp.as_service(statement text) returns void language plpgsql as $$
begin
  perform set_config('role', 'oikos_service', true);
  execute statement;
  perform set_config('role', 'none', true);
end $$;
-- Une action du service sur le prêt `loan` : annulation, ou défaut au jour présent.
create function pg_temp.run(action text, loan text) returns text language sql as $$
  select format('select pg_temp.as_service(%L)', format(case action
    when 'cancel' then 'insert into game.loan_cancellations (world_id, loan_id) values (%1$L, %2$L)'
    else 'update game.loans set status = ''defaulted'', defaulted_day = %3$s where id = %2$L' end,
    pg_temp.k('world'), pg_temp.k(loan), game.game_day_at(now())))
$$;
create function pg_temp.money() returns bigint language sql as $$
  select sum(balance)::bigint from game.accounts where world_id = pg_temp.k('world') and system_key is null
$$;

-- 1. En mer, un prêt maritime ne passe pas en défaut et ne s'annule pas (sa saisie et son prélèvement : migration 0503).
select throws_ok(pg_temp.run('cancel', 'ship1_loan'), '23001', 'a bottomry loan is cancelled once its cargo is lost at sea',
  'un prêt maritime ne s''annule pas avant l''arrivée');
select throws_ok(pg_temp.run('default', 'ship1_loan'), '23001', 'a bottomry loan defaults once its voyage has arrived',
  'en mer, même échu et trésorerie vide, un prêt maritime ne passe pas en défaut');
select throws_ok(pg_temp.run('default', 'stock_loan'), '23001', 'a bank loan defaults only with its seizure',
  'un prêt gagé, lui, ne passe en défaut que par sa saisie');

-- 2. À l'arrivée : le navire 1 perd sa cargaison en mer, le navire 2 la décharge à Dion.
do $$ begin perform pg_sleep(0.01); end $$;
select lives_ok(format($s$select pg_temp.as_service($q$
  update game.voyages set arrived_at = arrives_at where house_id = %1$L;
  update game.ships set docked_city_id = %2$L where house_id = %1$L;
  insert into game.stock_ledger (world_id, good_id, quantity, from_system, to_system, to_inventory_id, kind, voyage_id)
  select world_id, 'olives', 10, 'in_transit', case when ship_id = %3$L then 'lost_at_sea' end,
         case when ship_id <> %3$L then %4$L::uuid end, case when ship_id = %3$L then 'voyage.loss' else 'voyage.arrival' end, id
  from game.voyages where house_id = %1$L$q$)$s$, pg_temp.k('b'), pg_temp.k('dion'), pg_temp.k('ship1'), pg_temp.k('olives_dion')),
  'les deux navires arrivent à Dion');
create temporary table before_cancel as
  select pg_temp.money() as money, (select balance from game.accounts where id = pg_temp.k('vault')) as vault;
select throws_ok(pg_temp.run('cancel', 'ship2_loan'), '23001', 'a bottomry loan is cancelled once its cargo is lost at sea',
  'une cargaison arrivée n''éteint pas le prêt');
select throws_ok(pg_temp.run('default', 'ship1_loan'), '23001', 'a bottomry loan whose cargo was lost at sea does not default',
  'cargaison perdue, le prêt ne passe pas en défaut, même échu et trésorerie vide, avant son annulation');
select throws_ok(pg_temp.run('cancel', 'stock_loan'), '23001', 'a cancellation settles an outstanding bottomry loan',
  'un prêt gagé sur un stock ne s''annule pas');
select throws_ok(format($s$select pg_temp.as_service($q$insert into game.loan_cancellations (world_id, loan_id, voyage_id)
  values (%L, %L, %L)$q$)$s$, pg_temp.k('world'), pg_temp.k('ship2_loan'),
  (select voyage_id from game.loans where id = pg_temp.k('ship1_loan'))), '42501', null,
  'le service ne choisit pas le voyage d''une annulation');
select lives_ok(pg_temp.run('cancel', 'ship1_loan'), 'la cargaison perdue en mer éteint le prêt du navire 1');
select is((select status || ':' || outstanding || ':' || written_off || ':' || coalesce(defaulted_day::text, 'sans défaut')
  from game.loans where id = pg_temp.k('ship1_loan')), 'repaid:0:1100:sans défaut',
  'le prêt est soldé sans paiement ni défaut, tout son reste dû remis');
select is((select voyage_id from game.loan_cancellations where loan_id = pg_temp.k('ship1_loan')), (select voyage_id from game.loans where id = pg_temp.k('ship1_loan')),
  'la base pose le voyage de l''annulation');
select is((select balance from game.accounts where id = pg_temp.k('vault')), (select vault from before_cancel),
  'le coffre ne reçoit rien : la banque perd son principal');
select is(pg_temp.money(), (select money from before_cancel), 'aucune monnaie ne se crée ni ne se détruit');
select throws_ok(pg_temp.run('cancel', 'ship1_loan'), '23001', 'a cancellation settles an outstanding bottomry loan',
  'un prêt ne s''annule qu''une fois');
select throws_ok($$update game.loan_cancellations set created_at = now()$$, '23001', 'a loan cancellation does not change',
  'une annulation ne change pas');
select throws_ok($$delete from game.loan_cancellations$$, '23001', null, 'ni ne se supprime');
select lives_ok($$set constraints all immediate$$, 'l''arrivée, la perte et l''annulation sont cohérentes à la validation');
set constraints all deferred;

-- 3. Arrivé, le prêt du navire 2 suit l'échéance et le défaut du temple, sans saisie.
select lives_ok(pg_temp.run('default', 'ship2_loan'), 'il passe en défaut, échu et trésorerie vide');

-- 4. Lectures : l'emprunteur lit le reste dû remis de son prêt, jamais les annulations ; la banque, pas ses prêts.
create temporary table denied as select format('insert into game.loan_cancellations (world_id, loan_id) values (%L, %L)',
  pg_temp.k('world'), pg_temp.k('stock_loan')) as sql;
grant select on denied to authenticated;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-8000-0000000731bb", "role": "authenticated"}', true);
select results_eq($$select status, written_off::bigint from public.my_loans where voyage_id is not null order by status$$,
  $$values ('defaulted', 0::bigint), ('repaid', 1100::bigint)$$, 'Bob lit ses prêts maritimes et le reste dû remis');
select throws_ok($$select count(*) from game.loan_cancellations$$, '42501', null, 'un joueur ne lit pas les annulations');
select throws_ok((select sql from denied), '42501', null, 'ni n''en écrit');
select set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-8000-0000000731ba", "role": "authenticated"}', true);
select is((select count(*)::integer from public.my_loans) + (select count(*)::integer from game.loans), 0,
  'une autre maison, même celle de la banque, ne lit pas les prêts de Bob');
reset role;

select * from finish();
rollback;
