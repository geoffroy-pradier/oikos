begin;
select plan(24);

-- Jeu d'essai : un monde à lui, Pella et Dion, et un second monde, Thasos. Alice (a) tient la banque et a un navire ;
-- Bob (b) emprunte 1 000 oboles (100 de prime) sur le voyage de chacun de ses navires 1, 2 et 3 vers Dion, comme l'écrit
-- `voyage.depart` (#731), et 1 000 sur 10 olives. À Pella restent à quai ses navires 4, désarmé, 5, une galère, 6,
-- engagé dans un conflit en cours, 7, engagé dans un conflit fini, et 8, d'une classe que la configuration ne connaît
-- pas. Chloé (c), sans banque, a un navire à Pella ; Dora (d) tient une autre banque du même monde, à Dion ; une maison
-- de PNJ (n) a un navire à Pella. À Thasos, dans l'autre monde, Eudoxe (e) tient une banque et a un navire à quai.
create temporary table k (name text primary key, id uuid);
insert into k values ('world', '01900000-0000-7000-8000-0000001147f1'), ('world2', '01900000-0000-7000-8000-0000001147f2'),
  ('pella', '01900000-0000-7000-8000-0000001147c1'), ('dion', '01900000-0000-7000-8000-0000001147c2'),
  ('thasos', '01900000-0000-7000-8000-0000001147c3');
insert into k select n, ('00000000-0000-7000-8000-0000001147' || lpad(i::text, 2, '0'))::uuid
from unnest(array['a', 'b', 'c', 'd', 'n', 'e', 'ship_a', 'ship1', 'ship2', 'ship3', 'ship4', 'ship_c', 'ship_n',
  'ship_e', 'ship5', 'ship6', 'ship7', 'ship8', 'war', 'old_war']) with ordinality s (n, i);
create function pg_temp.k(n text) returns uuid language sql stable as $$ select id from k where name = n $$;
grant select on k to authenticated;
insert into game.worlds (id, slug, name) values (pg_temp.k('world'), 'maritime-1147', 'Maritime'),
  (pg_temp.k('world2'), 'thasos-1147', 'Thasos');
insert into game.cities (id, world_id, slug, name) values (pg_temp.k('pella'), pg_temp.k('world'), 'p1147', 'Pella'),
  (pg_temp.k('dion'), pg_temp.k('world'), 'd1147', 'Dion'), (pg_temp.k('thasos'), pg_temp.k('world2'), 't1147', 'Thasos');
insert into auth.users (id, email) select ('00000000-0000-4000-8000-0000001147b' || n)::uuid, 'maritime-1147-' || n || '@example.test'
from unnest(array['a', 'b', 'c', 'd', 'e']) n;
insert into game.houses (id, world_id, user_id, name, blazon, kind)
select pg_temp.k(n), pg_temp.k(case n when 'e' then 'world2' else 'world' end),
       case when n <> 'n' then ('00000000-0000-4000-8000-0000001147b' || n)::uuid end, 'Maison ' || n, '{}',
       case when n = 'n' then 'npc' else 'player' end
from unnest(array['a', 'b', 'c', 'd', 'n', 'e']) n;
insert into game.citizenships (house_id, city_id)
select pg_temp.k(n), pg_temp.k(case n when 'e' then 'thasos' when 'd' then 'dion' else 'pella' end)
from unnest(array['a', 'b', 'c', 'd', 'e']) n;
insert into game.accounts (world_id, kind, house_id) select pg_temp.k('world'), 'house', pg_temp.k(n) from unnest(array['a', 'b']) n;
insert into config.versions (id, payload) values ('00000000-0000-7000-8000-00000000c147',
  '{"clock": {"tickMinutes": 10, "dailyCloseHour": 4, "timezone": "Europe/Paris", "seasonDays": 7},
    "ships": {"classes": [{"id": "coaster", "capacityUnits": 300}, {"id": "galley", "capacityUnits": 0}]}}');
-- Une version de demain, où la galère et la barge porteront une cargaison : seule compte celle en vigueur.
insert into config.versions (id, payload) values ('00000000-0000-7000-8000-00000000c148',
  '{"ships": {"classes": [{"id": "galley", "capacityUnits": 10}, {"id": "barge", "capacityUnits": 10}]}}');
insert into config.activations (version_id, activate_at) values ('00000000-0000-7000-8000-00000000c147', now()),
  ('00000000-0000-7000-8000-00000000c148', now() + interval '1 day');
insert into game.banks (world_id, city_id, house_id, name, deposit_rate_bps, loan_rate_bps, charter_fee)
values (pg_temp.k('world'), pg_temp.k('pella'), pg_temp.k('a'), 'Trapeza Alkmaion', 0, 0, 0),
  (pg_temp.k('world'), pg_temp.k('dion'), pg_temp.k('d'), 'Trapeza Doris', 0, 0, 0),
  (pg_temp.k('world2'), pg_temp.k('thasos'), pg_temp.k('e'), 'Trapeza Thasou', 0, 0, 0);
insert into k select 'bank', id from game.banks where house_id = pg_temp.k('a');
insert into k select 'vault', id from game.accounts where bank_id = pg_temp.k('bank');
insert into k select 'treasury_' || n, a.id from game.accounts a, unnest(array['a', 'b']) n where a.house_id = pg_temp.k(n);
insert into k select 'faucet', id from game.accounts where world_id = pg_temp.k('world') and system_key = 'faucet_starting_grant';
insert into game.ships (id, world_id, house_id, class_id, docked_city_id)
select pg_temp.k(s), pg_temp.k(case s when 'ship_e' then 'world2' else 'world' end),
       pg_temp.k(case when s ~ '^ship_[a-z]$' then right(s, 1) else 'b' end),
       case s when 'ship5' then 'galley' when 'ship8' then 'barge' else 'coaster' end,
       pg_temp.k(case s when 'ship_e' then 'thasos' else 'pella' end)
from unnest(array['ship_a', 'ship1', 'ship2', 'ship3', 'ship4', 'ship_c', 'ship_n', 'ship_e', 'ship5', 'ship6', 'ship7',
  'ship8']) s;
update game.ships set laid_up_at = now() where id = pg_temp.k('ship4');
-- Engagements des navires 6 et 7, posés sans le décret, la contribution ni la garde de classe qui les précèdent en jeu.
set local session_replication_role = replica;
insert into game.conflicts (id, world_id, kind, declaration_decree_id, declaring_city_id, target_city_id, effect_bps,
  start_day, end_day, ended_at, ended_day, outcome)
select pg_temp.k(n), pg_temp.k('world'), 'blockade', gen_random_uuid(), pg_temp.k('dion'), pg_temp.k('pella'), 0, 0, 1,
       case n when 'old_war' then now() end, case n when 'old_war' then 1 end, case n when 'old_war' then 'expired' end
from unnest(array['war', 'old_war']) n;
insert into game.conflict_galleys (conflict_id, ship_id, world_id, house_id, contribution_id, class_id, value_oboles)
values (pg_temp.k('war'), pg_temp.k('ship6'), pg_temp.k('world'), pg_temp.k('b'), gen_random_uuid(), 'coaster', 1),
  (pg_temp.k('old_war'), pg_temp.k('ship7'), pg_temp.k('world'), pg_temp.k('b'), gen_random_uuid(), 'coaster', 1);
set local session_replication_role = origin;
insert into game.inventories (world_id, house_id, city_id, good_id)
select pg_temp.k('world'), pg_temp.k('b'), pg_temp.k(c), 'olives' from unnest(array['pella', 'dion']) c;
insert into k select 'olives_' || c.name, i.id from game.inventories i join k c on c.id = i.city_id where i.house_id = pg_temp.k('b');
insert into game.stock_ledger (world_id, good_id, quantity, from_system, to_inventory_id, kind)
values (pg_temp.k('world'), 'olives', 100, 'production', pg_temp.k('olives_pella'), 'test');
-- `amount` oboles d'un compte à l'autre, par une écriture `kind` (méta : la banque, plus `meta`) ; rend l'écriture.
create function pg_temp.move(kind text, src uuid, dst uuid, amount bigint, meta jsonb = '{}') returns uuid language plpgsql as $$
declare entry uuid;
begin
  insert into game.ledger_entries (world_id, kind, meta)
  values (pg_temp.k('world'), kind, jsonb_build_object('bankId', pg_temp.k('bank')) || meta) returning id into entry;
  insert into game.ledger_lines (entry_id, account_id, amount) values (entry, dst, amount), (entry, src, -amount);
  return entry;
end $$;
create function pg_temp.close_at(d int) returns timestamptz language sql as $$
  select min(t) from generate_series((date '1970-01-01' + d - 1)::timestamp at time zone 'UTC',
    (date '1970-01-01' + d + 2)::timestamp at time zone 'UTC', interval '15 minutes') t where game.game_day_at(t) >= d
$$;
-- Offres, départs et prêts : les navires 1 et 2 arrivent dans une milliseconde, le navire 3 dans un jour.
do $$
declare offer uuid; voyage uuid; ship text; d int := game.game_day_at(now());
begin
  perform pg_temp.move('test.seed', pg_temp.k('faucet'), pg_temp.k('treasury_a'), 5000);
  perform pg_temp.move('bank.capital_in', pg_temp.k('treasury_a'), pg_temp.k('vault'), 5000);
  foreach ship in array array['ship1', 'ship2', 'ship3', 'stock'] loop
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
              now() + case ship when 'ship3' then interval '1 day' else interval '1 millisecond' end, 5000)
      returning id into voyage;
      insert into k values ('voyage_' || ship, voyage);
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

-- Arrivée à Dion : le navire 1 perd sa cargaison en mer et son prêt s'annule ; le navire 2 la décharge, et l'arrivée
-- prélève tout son reste dû, comme l'étape `bottomryArrivals` (#731).
do $$ begin perform pg_sleep(0.01); end $$;
do $$
declare entry uuid;
begin
  update game.voyages set arrived_at = arrives_at where id in (pg_temp.k('voyage_ship1'), pg_temp.k('voyage_ship2'));
  update game.ships set docked_city_id = pg_temp.k('dion') where id in (pg_temp.k('ship1'), pg_temp.k('ship2'));
  insert into game.stock_ledger (world_id, good_id, quantity, from_system, to_system, to_inventory_id, kind, voyage_id)
  values (pg_temp.k('world'), 'olives', 10, 'in_transit', 'lost_at_sea', null, 'voyage.loss', pg_temp.k('voyage_ship1')),
    (pg_temp.k('world'), 'olives', 10, 'in_transit', null, pg_temp.k('olives_dion'), 'voyage.arrival', pg_temp.k('voyage_ship2'));
  insert into game.loan_cancellations (world_id, loan_id) values (pg_temp.k('world'), pg_temp.k('ship1_loan'));
  entry := pg_temp.move('bank.loan_repay', pg_temp.k('treasury_b'), pg_temp.k('vault'), 1100,
    jsonb_build_object('loanId', pg_temp.k('ship2_loan'), 'voyageId', pg_temp.k('voyage_ship2')));
  insert into game.loan_repayments (world_id, loan_id, house_id, interest, principal, game_day, ledger_entry_id)
  values (pg_temp.k('world'), pg_temp.k('ship2_loan'), pg_temp.k('b'), 100, 1000, game.game_day_at(now()), entry);
  set constraints all immediate;
  set constraints all deferred;
end $$;

-- Lecture `as_user` de l'utilisateur de la maison `n` : la requête `q`, rendue en texte.
create function pg_temp.read_as(n text, q text) returns text language plpgsql as $$
declare result text;
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-4000-8000-0000001147b' || n,
    'role', 'authenticated')::text, true);
  execute q into result;
  perform set_config('role', 'none', true);
  return result;
end $$;
create function pg_temp.name(id uuid) returns text language sql stable as $$ select name from k where k.id = $1 $$;
grant execute on function pg_temp.k(text), pg_temp.name(uuid) to authenticated;

-- 1. Le banquier lit le voyage de chaque prêt maritime, son navire, sa cité d'arrivée et son arrivée, et distingue
-- l'annulation (cargaison perdue) d'un remboursement : les deux prêts sont soldés, un seul a un instant d'annulation.
select is(pg_temp.read_as('a', $q$select string_agg(concat_ws(':', collateral_kind,
    coalesce(pg_temp.name(voyage_id), '-'), coalesce(pg_temp.name(collateral_ship_id), '-'),
    coalesce(pg_temp.name(collateral_to_city_id), '-'), case when voyage_arrived_at is null then 'en mer ou sans voyage'
    else 'arrivé' end, case when cancelled_at is null then 'non annulé' else 'annulé' end, status, written_off,
    coalesce(defaulted_day::text, 'sans défaut')), ' | ' order by pg_temp.name(collateral_ship_id) nulls last)
  from public.my_bank_loans l$q$),
  concat_ws(' | ',
    'voyage:voyage_ship1:ship1:dion:arrivé:annulé:repaid:1100:sans défaut',
    'voyage:voyage_ship2:ship2:dion:arrivé:non annulé:repaid:0:sans défaut',
    'voyage:voyage_ship3:ship3:dion:en mer ou sans voyage:non annulé:active:0:sans défaut',
    'stock:-:-:-:en mer ou sans voyage:non annulé:active:0:sans défaut'),
  'le banquier lit voyage, navire, arrivée et annulation de chaque prêt de sa banque');
select is(pg_temp.read_as('a', $q$select voyage_arrived_at::text from public.my_bank_loans
  where voyage_id = pg_temp.k('voyage_ship2')$q$), (select arrived_at::text from game.voyages where id = pg_temp.k('voyage_ship2')),
  'l''arrivée lue est celle du voyage');
select is(pg_temp.read_as('a', $q$select (cancelled_at = now())::text from public.my_bank_loans
  where voyage_id = pg_temp.k('voyage_ship1')$q$), 'true', 'l''instant d''annulation est celui de l''arrivée qui l''a faite');

-- 2. Les navires que le banquier peut nommer : ceux des autres maisons de joueurs qui pourraient partir de son port,
-- à quai dans la cité de sa banque, armés, d'une classe qui porte une cargaison et engagés dans aucun conflit en cours ;
-- leur classe et cette cité, rien d'autre.
select is(pg_temp.read_as('a', $q$select string_agg(concat_ws(':', pg_temp.name(id), pg_temp.name(house_id), class_id,
  coalesce(pg_temp.name(docked_city_id), 'en mer')), ' ' order by pg_temp.name(id) collate "C") from public.bank_borrower_ships$q$),
  'ship7:b:coaster:pella ship_c:c:coaster:pella',
  'le banquier lit les navires prêts à partir de son port des maisons de joueurs de son monde, hors les siens');
select columns_are('public', 'bank_borrower_ships', array['id', 'house_id', 'class_id', 'docked_city_id'],
  'ni le désarmement ni le voyage d''un navire ne se lisent');
select is(pg_temp.read_as('a', $q$select count(*)::text from public.bank_borrower_ships
  where id in (pg_temp.k('ship1'), pg_temp.k('ship2'))$q$), '0', 'un navire à quai dans un autre port ne se lit pas');
select is(pg_temp.read_as('a', 'select count(*)::text from public.bank_borrower_ships where id = pg_temp.k(''ship5'')'), '0',
  'une galère, qui ne porte aucune cargaison, ne se lit pas');
select is(pg_temp.read_as('a', 'select count(*)::text from public.bank_borrower_ships where id = pg_temp.k(''ship8'')'), '0',
  'un navire d''une classe que la configuration en vigueur ne connaît pas ne se lit pas');
select is(pg_temp.read_as('a', 'select count(*)::text from public.bank_borrower_ships where id = pg_temp.k(''ship4'')'), '0',
  'un navire désarmé ne se lit pas');
select is(pg_temp.read_as('a', 'select count(*)::text from public.bank_borrower_ships where id = pg_temp.k(''ship6'')'), '0',
  'un navire engagé dans un conflit en cours ne se lit pas');
select is(pg_temp.read_as('a', 'select count(*)::text from public.bank_borrower_ships where id = pg_temp.k(''ship7'')'), '1',
  'un navire dont le conflit est fini se lit de nouveau');
select is(pg_temp.read_as('d', $q$select string_agg(pg_temp.name(id), ' ' order by pg_temp.name(id) collate "C")
  from public.bank_borrower_ships$q$), 'ship1 ship2',
  'le banquier de Dion lit les navires à quai à Dion, et aucun de ceux de Pella');

-- 3. Ni l'emprunteur, ni une maison sans banque, ni un autre banquier, ni une maison d'un autre monde ne lisent les
-- prêts de la banque ; sans banque dans son monde, une maison ne lit aucun navire d'une autre.
select is(pg_temp.read_as('b', 'select count(*)::text from public.my_bank_loans'), '0',
  'l''emprunteur ne lit pas les prêts de la banque par la vue du banquier');
select is(pg_temp.read_as('b', 'select count(*)::text from public.bank_borrower_ships'), '0',
  'l''emprunteur, sans banque, ne lit aucun navire d''une autre maison');
select is(pg_temp.read_as('c', 'select count(*)::text from public.bank_borrower_ships'), '0',
  'une maison sans banque ne lit aucun navire d''une autre maison');
select is(pg_temp.read_as('c', 'select count(*)::text from public.my_bank_loans'), '0', 'ni les prêts d''une banque');
select is(pg_temp.read_as('d', 'select count(*)::text from public.my_bank_loans'), '0',
  'un autre banquier ne lit pas les prêts d''une banque qui n''est pas la sienne');
select is(pg_temp.read_as('e', 'select count(*)::text from public.bank_borrower_ships'), '0',
  'le banquier d''un autre monde ne lit aucun navire de celui-ci');
select is(pg_temp.read_as('c', 'select count(*)::text from game.ships where house_id <> pg_temp.k(''c'')'), '0',
  'la règle par ligne des navires reste celle de leur maison');

-- 4. Personne n'écrit par ces vues ni dans la table des navires ; un visiteur anonyme ne les lit pas.
select ok(not has_table_privilege('authenticated', 'public.bank_borrower_ships', 'INSERT, UPDATE, DELETE, TRUNCATE')
  and not has_table_privilege('authenticated', 'public.my_bank_loans', 'INSERT, UPDATE, DELETE, TRUNCATE'),
  'un joueur n''a que la lecture de ces vues');
select ok(not has_function_privilege('anon', 'game.bank_borrower_ships()', 'EXECUTE')
  and not has_function_privilege('oikos_service', 'game.bank_borrower_ships()', 'EXECUTE')
  and not has_function_privilege('anon', 'game.my_bank_loans()', 'EXECUTE'),
  'ni un visiteur ni le service n''exécutent leurs fonctions');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-8000-0000001147ba", "role": "authenticated"}', true);
select throws_ok($$update game.ships set docked_city_id = null$$, '42501', null, 'le banquier n''écrit pas les navires');
reset role;
set local role anon;
select throws_ok($$select count(*) from public.bank_borrower_ships$$, '42501', null, 'un visiteur ne lit pas les navires');
select throws_ok($$select count(*) from public.my_bank_loans$$, '42501', null, 'ni les prêts d''une banque');
reset role;

select * from finish();
rollback;
