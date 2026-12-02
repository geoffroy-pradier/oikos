begin;
select plan(30);

-- Jeu d'essai : un monde à lui, trois cités, Pella, Dion et Kos. Alice (a) tient la banque, 20 000 oboles au coffre ;
-- Bob (b) a deux navires à Pella, 100 olives à Pella ; Chloé (c) a un navire à Pella. Les prêts sont écrits comme
-- `voyage.depart` les écrit (#731) : le voyage, puis le décaissement et le prêt, dans la même transaction.
insert into game.worlds (id, slug, name) values ('01900000-0000-7000-8000-0000000731f1', 'maritime-731', 'Maritime');
insert into game.cities (id, world_id, slug, name) values
  ('01900000-0000-7000-8000-0000000731c2', '01900000-0000-7000-8000-0000000731f1', 'p731', 'Pella'),
  ('01900000-0000-7000-8000-0000000731c3', '01900000-0000-7000-8000-0000000731f1', 'd731', 'Dion'),
  ('01900000-0000-7000-8000-0000000731c4', '01900000-0000-7000-8000-0000000731f1', 'k731', 'Kos');
insert into auth.users (id, email)
select ('00000000-0000-4000-8000-0000000731b' || n)::uuid, 'maritime-731-' || n || '@example.test' from unnest(array['a', 'b', 'c']) n;
insert into game.houses (id, world_id, user_id, name, blazon, kind)
select ('00000000-0000-7000-8000-0000000731' || n || '2')::uuid, '01900000-0000-7000-8000-0000000731f1',
       ('00000000-0000-4000-8000-0000000731b' || n)::uuid, name, '{}', 'player'
from (values ('a', 'Alcméonides'), ('b', 'Philaïdes'), ('c', 'Kerykes')) h (n, name);
insert into game.citizenships (house_id, city_id)
select id, '01900000-0000-7000-8000-0000000731c2' from game.houses where world_id = '01900000-0000-7000-8000-0000000731f1';
insert into game.accounts (world_id, kind, house_id)
select world_id, 'house', id from game.houses where world_id = '01900000-0000-7000-8000-0000000731f1';
insert into config.versions (id, payload) values ('00000000-0000-7000-8000-00000000c731',
  '{"clock": {"tickMinutes": 10, "dailyCloseHour": 4, "timezone": "Europe/Paris", "seasonDays": 7},
    "templeTreasury": {"policyRateBps": 0, "termDays": [30], "principalCaps": [], "dishonorDays": 28}}');
insert into config.activations (version_id, activate_at) values ('00000000-0000-7000-8000-00000000c731', now());
insert into game.banks (world_id, city_id, house_id, name, deposit_rate_bps, loan_rate_bps, charter_fee)
values ('01900000-0000-7000-8000-0000000731f1', '01900000-0000-7000-8000-0000000731c2', '00000000-0000-7000-8000-0000000731a2',
        'Trapeza Alkmaion', 100, 800, 0);
insert into game.ships (id, world_id, house_id, class_id, docked_city_id)
select ('00000000-0000-7000-8000-0000000731e' || s)::uuid, '01900000-0000-7000-8000-0000000731f1',
       ('00000000-0000-7000-8000-0000000731' || n || '2')::uuid, 'coaster', '01900000-0000-7000-8000-0000000731c2'
from (values (1, 'b'), (2, 'b'), (3, 'c')) s (s, n);

create function pg_temp.house(n text) returns uuid language sql as $$
  select ('00000000-0000-7000-8000-0000000731' || n || '2')::uuid
$$;
create function pg_temp.city(c text) returns uuid language sql as $$ select ('01900000-0000-7000-8000-0000000731' || c)::uuid $$;
create function pg_temp.ship(s int) returns uuid language sql as $$ select ('00000000-0000-7000-8000-0000000731e' || s)::uuid $$;
create function pg_temp.bank() returns uuid language sql as $$ select id from game.banks where house_id = pg_temp.house('a') $$;
create function pg_temp.vault_id() returns uuid language sql as $$ select id from game.accounts where bank_id = pg_temp.bank() $$;
create function pg_temp.treasury(n text) returns uuid language sql as $$
  select id from game.accounts where kind = 'house' and house_id = pg_temp.house(n)
$$;
create function pg_temp.today() returns int language sql as $$ select game.game_day_at(now()) $$;
create function pg_temp.close_at(d int) returns timestamptz language sql as $$
  select min(t) from generate_series((date '1970-01-01' + d - 1)::timestamp at time zone 'UTC',
    (date '1970-01-01' + d + 2)::timestamp at time zone 'UTC', interval '15 minutes') t
  where game.game_day_at(t) >= d
$$;
create function pg_temp.as_service(statement text) returns void language plpgsql as $$
begin
  perform set_config('role', 'oikos_service', true);
  execute statement;
  perform set_config('role', 'none', true);
end $$;
-- Offres créées par `pg_temp.offer`, dans l'ordre : toutes portent le même `created_at` (celui de la transaction) et deux
-- identifiants uuid_v7 d'une même milliseconde ne suivent pas l'ordre des insertions, d'où ce journal (#1215).
create temporary table made_offers (seq serial primary key, id uuid not null unique);
-- Offre de la banque à Bob, garantie par le voyage du navire `ship` de `origin` à `destination` (ou par un stock).
create function pg_temp.offer(ship int, origin text = 'c2', destination text = 'c3', n text = 'b') returns uuid
language plpgsql as $$
begin
  perform pg_temp.as_service(format('insert into game.bank_loan_offers (world_id, bank_id, borrower_house_id, principal,
    rate_bps, term_days, collateral_kind, collateral_city_id, collateral_ship_id, collateral_to_city_id, collateral_good_id,
    collateral_quantity) values (%L, %L, %L, 1000, 36500, 10, %L, %L, %L, %L, %L, %L)', '01900000-0000-7000-8000-0000000731f1',
    pg_temp.bank(), pg_temp.house(n), case when ship is null then 'stock' else 'voyage' end, pg_temp.city(origin),
    pg_temp.ship(ship), case when ship is not null then pg_temp.city(destination) end,
    case when ship is null then 'olives' end, case when ship is null then 10 end));
  insert into made_offers (id) select o.id from game.bank_loan_offers o
  where o.world_id = '01900000-0000-7000-8000-0000000731f1' and o.id not in (select m.id from made_offers m);
  return (select id from made_offers order by seq desc limit 1);
end $$;
-- Départ du navire `ship` de Pella vers `destination`, au nom du service ; rend le voyage.
create function pg_temp.depart(ship int, destination text = 'c3') returns uuid language plpgsql as $$
begin
  perform pg_temp.as_service(format('insert into game.voyages (world_id, house_id, ship_id, from_city_id, to_city_id,
    arrives_at, loss_risk_bps) select world_id, house_id, id, docked_city_id, %L, now() + interval ''1 hour'', 5000
    from game.ships where id = %L; update game.ships set docked_city_id = null where id = %2$L',
    pg_temp.city(destination), pg_temp.ship(ship)));
  return (select id from game.voyages where ship_id = pg_temp.ship(ship));
end $$;
-- Prêt de l'offre `offer`, nommant le voyage `voyage`, écrit comme l'écrit `voyage.depart` (principal 1 000, 100 d'intérêt).
create function pg_temp.lend(offer uuid, voyage uuid, n text = 'b') returns text language sql as $$
  select format($s$select pg_temp.as_service($q$
    with entry as (insert into game.ledger_entries (world_id, kind, meta) values (%1$L, 'bank.loan_disburse',
                     jsonb_build_object('bankId', %2$L::uuid)) returning id),
         lines as (insert into game.ledger_lines (entry_id, account_id, amount)
                   select id, a, m from entry, (values (%3$L::uuid, 1000), (%4$L::uuid, -1000)) v (a, m))
    insert into game.loans (world_id, lender, borrower_house_id, principal, rate_bps, term_days, interest, borrowed_day,
      due_day, due_at, disbursement_entry_id, bank_id, offer_id, voyage_id)
    select %1$L, 'bank', %5$L, 1000, 36500, 10, 100, %6$s, %7$s, %8$L, id, %2$L, %9$L, %10$L from entry$q$)$s$,
    '01900000-0000-7000-8000-0000000731f1', pg_temp.bank(), pg_temp.treasury(n), pg_temp.vault_id(), pg_temp.house(n),
    pg_temp.today(), pg_temp.today() + 10, pg_temp.close_at(pg_temp.today() + 10), offer, voyage)
$$;

do $$
declare entry uuid;
begin
  insert into game.ledger_entries (world_id, kind) values ('01900000-0000-7000-8000-0000000731f1', 'house.starting_grant')
  returning id into entry;
  insert into game.ledger_lines (entry_id, account_id, amount)
  select entry, id, case when kind = 'house' then 20000 else -20000 end from game.accounts
  where house_id = pg_temp.house('a') or (world_id = '01900000-0000-7000-8000-0000000731f1' and system_key = 'faucet_starting_grant');
  insert into game.ledger_entries (world_id, kind, meta)
  values ('01900000-0000-7000-8000-0000000731f1', 'bank.capital_in', jsonb_build_object('bankId', pg_temp.bank()))
  returning id into entry;
  insert into game.ledger_lines (entry_id, account_id, amount)
  values (entry, pg_temp.vault_id(), 20000), (entry, pg_temp.treasury('a'), -20000);
end $$;
insert into game.inventories (world_id, house_id, city_id, good_id)
values ('01900000-0000-7000-8000-0000000731f1', pg_temp.house('b'), pg_temp.city('c2'), 'olives');
insert into game.stock_ledger (world_id, good_id, quantity, from_system, to_inventory_id, kind)
select '01900000-0000-7000-8000-0000000731f1', 'olives', 100, 'production', id, 'test'
from game.inventories where house_id = pg_temp.house('b');

-- 1. L'offre : un navire de l'emprunteur, une cité de départ et une cité d'arrivée distinctes, rien d'autre.
create temporary table offers (name text primary key, id uuid);
select lives_ok($$insert into offers values ('b1', pg_temp.offer(1)), ('b2', pg_temp.offer(2)), ('b1bis', pg_temp.offer(1)),
  ('b2kos', pg_temp.offer(2, 'c2', 'c4')), ('stock', pg_temp.offer(null))$$,
  'la banque offre des prêts garantis par un voyage, et un prêt gagé sur un stock');
select throws_ok($$select pg_temp.offer(3)$$, '23503', null, 'le navire d''une autre maison ne garantit pas le prêt de Bob');
select throws_ok($$select pg_temp.offer(1, 'c2', 'c2')$$, '23514', null, 'un voyage va d''une cité à une autre');
select throws_ok($$select pg_temp.as_service(format('insert into game.bank_loan_offers (world_id, bank_id, borrower_house_id,
  principal, rate_bps, term_days, collateral_kind, collateral_city_id, collateral_ship_id) values (%L, %L, %L, 1000, 36500, 10,
  %L, %L, %L)', '01900000-0000-7000-8000-0000000731f1', pg_temp.bank(), pg_temp.house('b'), 'voyage', pg_temp.city('c2'),
  pg_temp.ship(1)))$$, '23514', null, 'un voyage sans cité d''arrivée n''est pas une garantie');
select throws_ok($$select pg_temp.as_service(format('insert into game.bank_loan_offers (world_id, bank_id, borrower_house_id,
  principal, rate_bps, term_days, collateral_kind, collateral_city_id, collateral_good_id, collateral_quantity,
  collateral_ship_id) values (%L, %L, %L, 1000, 36500, 10, %L, %L, %L, 10, %L)', '01900000-0000-7000-8000-0000000731f1',
  pg_temp.bank(), pg_temp.house('b'), 'stock', pg_temp.city('c2'), 'olives', pg_temp.ship(1)))$$, '23514', null,
  'un stock gagé ne nomme pas de navire');
select throws_ok($$update game.bank_loan_offers set collateral_to_city_id = pg_temp.city('c4')
  where id = (select id from offers where name = 'b1')$$, '23001', 'a loan offer keeps its terms',
  'la route d''une offre ne change pas, même pour le propriétaire');
select throws_ok($$select pg_temp.as_service(format('update game.bank_loan_offers set collateral_ship_id = %L where id = %L',
  pg_temp.ship(2), (select id from offers where name = 'b1')))$$, '42501', null, 'ni son navire, pour le service');

-- 2. Le prêt nomme le voyage de son offre, parti maintenant : ce navire, cette route.
create temporary table voyages (ship int primary key, id uuid);
insert into voyages values (1, pg_temp.depart(1)), (2, pg_temp.depart(2));
select throws_ok(pg_temp.lend((select id from offers where name = 'b1'), (select id from voyages where ship = 2)), '23514',
  'a bank loan pledges collateral its borrower holds free', 'le voyage d''un autre navire ne garantit pas l''offre');
select throws_ok(pg_temp.lend((select id from offers where name = 'b2kos'), (select id from voyages where ship = 2)), '23514',
  'a bank loan pledges collateral its borrower holds free', 'ni le voyage du bon navire vers une autre cité');
select throws_ok(pg_temp.lend((select id from offers where name = 'b1'), null), '23514',
  'a bank loan pledges collateral its borrower holds free', 'ni aucun voyage');
select throws_ok(pg_temp.lend((select id from offers where name = 'stock'), (select id from voyages where ship = 1)), '23514',
  'a bank loan pledges collateral its borrower holds free', 'un prêt gagé sur un stock ne nomme pas de voyage');
-- Pas d'assurance prise après coup : le voyage du navire 2, antidaté puis arrivé (gardes levées), ne garantit plus l'offre.
create function pg_temp.reshape(departed interval, arrived boolean) returns void language plpgsql as $$
begin
  set local session_replication_role = replica;
  update game.voyages set departed_at = now() - departed, arrived_at = case when arrived then arrives_at end
  where ship_id = pg_temp.ship(2);
  set local session_replication_role = origin;
end $$;
select pg_temp.reshape(interval '30 minutes', false);
select throws_ok(pg_temp.lend((select id from offers where name = 'b2'), (select id from voyages where ship = 2)), '23514',
  'a bank loan pledges collateral its borrower holds free', 'un voyage parti plus tôt, encore en mer, ne garantit pas l''offre');
select pg_temp.reshape(interval '0', true);
select throws_ok(pg_temp.lend((select id from offers where name = 'b2'), (select id from voyages where ship = 2)), '23514',
  'a bank loan pledges collateral its borrower holds free', 'ni un voyage déjà arrivé');
select pg_temp.reshape(interval '0', false);
select lives_ok(pg_temp.lend((select id from offers where name = 'b1'), (select id from voyages where ship = 1)),
  'le départ du navire 1 vers Dion accepte l''offre et verse le principal');
select lives_ok($$set constraints all immediate$$, 'le décaissement, le prêt et le voyage sont cohérents à la validation');
set constraints all deferred;
select is((select voyage_id from game.loans where offer_id = (select id from offers where name = 'b1')),
  (select id from voyages where ship = 1), 'le prêt nomme son voyage');
select is((select status from game.bank_loan_offers where id = (select id from offers where name = 'b1')), 'accepted',
  'et ferme son offre');
select is((select balance from game.accounts where id = pg_temp.treasury('b')), 1000::bigint, 'le principal est versé à Bob');
select is((select quantity || '/' || reserved from game.inventories where house_id = pg_temp.house('b')), '100/0',
  'aucun stock de Bob n''est bloqué');
select throws_ok(pg_temp.lend((select id from offers where name = 'b1bis'), (select id from voyages where ship = 1)), '23505',
  null, 'un voyage ne garantit qu''un prêt');
select throws_ok($$update game.loans set voyage_id = null where voyage_id is not null$$, '23001', null,
  'le voyage fait partie des conditions du prêt');
select throws_ok($$select pg_temp.as_service('update game.loans set voyage_id = null where voyage_id is not null')$$,
  '42501', null, 'que le service ne récrit pas');
select lives_ok(pg_temp.lend((select id from offers where name = 'b2'), (select id from voyages where ship = 2)),
  'parti maintenant et en mer, le même voyage du navire 2 garantit l''offre');

-- 3. Lectures : l'emprunteur lit la garantie de ses offres et le voyage de son prêt ; le banquier, celle de ses offres ;
-- une maison tierce rien.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-8000-0000000731bb", "role": "authenticated"}', true);
select results_eq($$select collateral_kind, collateral_ship_id, collateral_city_id, collateral_to_city_id from public.my_loan_offers
  where status = 'accepted' order by collateral_ship_id$$,
  $$values ('voyage', '00000000-0000-7000-8000-0000000731e1'::uuid, '01900000-0000-7000-8000-0000000731c2'::uuid,
            '01900000-0000-7000-8000-0000000731c3'::uuid),
           ('voyage', '00000000-0000-7000-8000-0000000731e2'::uuid, '01900000-0000-7000-8000-0000000731c2'::uuid,
            '01900000-0000-7000-8000-0000000731c3'::uuid)$$, 'l''emprunteur lit le navire et la route de l''offre');
select results_eq($$select voyage_id is not null, written_off::bigint, outstanding::bigint from public.my_loans$$,
  $$values (true, 0::bigint, 1100::bigint), (true, 0::bigint, 1100::bigint)$$, 'et le voyage de ses prêts');
select set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-8000-0000000731ba", "role": "authenticated"}', true);
select is((select count(*)::integer from public.my_bank_loan_offers where collateral_kind = 'voyage'
  and collateral_ship_id is not null and collateral_to_city_id is not null), 4, 'le banquier lit la garantie de ses offres');
select set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-8000-0000000731bc", "role": "authenticated"}', true);
select is((select count(*)::integer from public.my_loan_offers) + (select count(*)::integer from public.my_loans)
  + (select count(*)::integer from public.my_bank_loan_offers), 0, 'une maison tierce ne lit ni les offres ni le prêt');
select is((select count(*)::integer from game.bank_loan_offers) + (select count(*)::integer from game.loans), 0,
  'ni par les tables');
select throws_ok($$update game.loans set voyage_id = null$$, '42501', null, 'un joueur n''écrit aucun prêt');
reset role;
set local role anon;
select throws_ok($$select voyage_id from game.loans$$, '42501', null, 'un visiteur ne lit aucun voyage de prêt');
reset role;

select * from finish();
rollback;
