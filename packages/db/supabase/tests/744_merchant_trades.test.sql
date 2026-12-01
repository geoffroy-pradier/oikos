begin;
select plan(32);

-- Marché au prix affiché des marchands PNJ (#744). Un monde à lui, deux cités ; Alice a un stock d'huile et de l'étain à
-- Kallistè, et du vin à Elaia. Trois escales à Kallistè, posées garde levée : en cours (achat de 50 huiles à 30, vente de
-- 20 étains à 40, achat de 100 vins à 36), finie, et à venir.
insert into config.versions (id, payload) values ('00000000-0000-7000-8000-00000000c745', '{}');
insert into game.worlds (id, slug, name) values ('01900000-0000-7000-8000-0000000745f0', 'marches', 'Marchés');
insert into game.cities (id, world_id, slug, name) values
  ('01900000-0000-7000-8000-0000000745f1', '01900000-0000-7000-8000-0000000745f0', 'kalliste', 'Kallistè'),
  ('01900000-0000-7000-8000-0000000745f2', '01900000-0000-7000-8000-0000000745f0', 'elaia', 'Elaia');
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000000745aa', 'marches-alice@example.test'),
  ('00000000-0000-4000-8000-0000000745bb', 'marches-bob@example.test');
insert into game.houses (id, world_id, user_id, name, blazon) values
  ('00000000-0000-7000-8000-0000000745a1', '01900000-0000-7000-8000-0000000745f0', '00000000-0000-4000-8000-0000000745aa', 'Alcméonides', '{}'),
  ('00000000-0000-7000-8000-0000000745b1', '01900000-0000-7000-8000-0000000745f0', '00000000-0000-4000-8000-0000000745bb', 'Philaïdes', '{}');
insert into game.accounts (id, world_id, kind, house_id) values
  ('00000000-0000-7000-8000-0000000745aa', '01900000-0000-7000-8000-0000000745f0', 'house', '00000000-0000-7000-8000-0000000745a1'),
  ('00000000-0000-7000-8000-0000000745bb', '01900000-0000-7000-8000-0000000745f0', 'house', '00000000-0000-7000-8000-0000000745b1');
insert into game.inventories (id, world_id, house_id, city_id, good_id) values
  ('00000000-0000-7000-8000-0000000745c1', '01900000-0000-7000-8000-0000000745f0', '00000000-0000-7000-8000-0000000745a1', '01900000-0000-7000-8000-0000000745f1', 'olive_oil'),
  ('00000000-0000-7000-8000-0000000745c2', '01900000-0000-7000-8000-0000000745f0', '00000000-0000-7000-8000-0000000745a1', '01900000-0000-7000-8000-0000000745f1', 'tin'),
  ('00000000-0000-7000-8000-0000000745c3', '01900000-0000-7000-8000-0000000745f0', '00000000-0000-7000-8000-0000000745a1', '01900000-0000-7000-8000-0000000745f2', 'olive_oil'),
  ('00000000-0000-7000-8000-0000000745c4', '01900000-0000-7000-8000-0000000745f0', '00000000-0000-7000-8000-0000000745a1', '01900000-0000-7000-8000-0000000745f1', 'wine');
insert into game.stock_ledger (world_id, good_id, quantity, from_system, to_inventory_id, kind)
select '01900000-0000-7000-8000-0000000745f0', good_id, 100, 'production', id, 'site.collect' from game.inventories
where world_id = '01900000-0000-7000-8000-0000000745f0';
insert into game.daily_closes (world_id, game_day, close_at, config_version_id)
values ('01900000-0000-7000-8000-0000000745f0', 90, now() - interval '9 days', '00000000-0000-7000-8000-00000000c745');
alter table game.merchant_visits disable trigger merchant_visits_guard;
alter table game.merchant_offers disable trigger merchant_offers_guard;
insert into game.merchant_visits (id, world_id, model, city_id, planned_day, start_day, end_day, starts_at, ends_at, seed) values
  ('00000000-0000-7000-8000-0000000745d1', '01900000-0000-7000-8000-0000000745f0', 'phoenician', '01900000-0000-7000-8000-0000000745f1',
   90, 98, 101, now() - interval '1 hour', now() + interval '1 day', repeat('ab', 32)),
  ('00000000-0000-7000-8000-0000000745d2', '01900000-0000-7000-8000-0000000745f0', 'cretan', '01900000-0000-7000-8000-0000000745f1',
   90, 95, 96, now() - interval '2 days', now(), repeat('ab', 32)),
  ('00000000-0000-7000-8000-0000000745d3', '01900000-0000-7000-8000-0000000745f0', 'delian', '01900000-0000-7000-8000-0000000745f1',
   90, 99, 100, now() + interval '1 second', now() + interval '2 days', repeat('ab', 32));
insert into game.merchant_offers (id, world_id, visit_id, good_id, side, quantity, price_oboles) values
  ('00000000-0000-7000-8000-0000000745e1', '01900000-0000-7000-8000-0000000745f0', '00000000-0000-7000-8000-0000000745d1', 'olive_oil', 'buy', 50, 30),
  ('00000000-0000-7000-8000-0000000745e2', '01900000-0000-7000-8000-0000000745f0', '00000000-0000-7000-8000-0000000745d1', 'tin', 'sell', 20, 40),
  ('00000000-0000-7000-8000-0000000745e3', '01900000-0000-7000-8000-0000000745f0', '00000000-0000-7000-8000-0000000745d2', 'olive_oil', 'buy', 50, 30),
  ('00000000-0000-7000-8000-0000000745e4', '01900000-0000-7000-8000-0000000745f0', '00000000-0000-7000-8000-0000000745d3', 'olive_oil', 'buy', 50, 30),
  ('00000000-0000-7000-8000-0000000745e5', '01900000-0000-7000-8000-0000000745f0', '00000000-0000-7000-8000-0000000745d1', 'wine', 'buy', 100, 36);
set constraints game.merchant_visits_played_close immediate;
alter table game.merchant_visits enable trigger merchant_visits_guard;
alter table game.merchant_offers enable trigger merchant_offers_guard;
set constraints game.merchant_visits_played_close deferred;

create function pg_temp.account(key text) returns uuid language sql as $$
  select id from game.accounts where world_id = '01900000-0000-7000-8000-0000000745f0' and system_key = key
$$;
create function pg_temp.balance(id uuid) returns bigint language sql as $$ select balance from game.accounts a where a.id = $1 $$;
create function pg_temp.stock(id uuid) returns bigint language sql as $$ select quantity from game.inventories i where i.id = $1 $$;
-- Un marché de `quantity` unités sur l'offre `offer`, sous le rôle de service : une écriture `kind` aux lignes
-- (trésorerie `house`, montant `oboles`) et (compte système `merchant`, `-oboles`), puis le mouvement du stock `stock`
-- (depuis ou vers `ends`, selon `outward`), puis, si `immediate`, les contrôles différés forcés.
create function pg_temp.trade(offer uuid, stock uuid, quantity bigint, oboles bigint, merchant text, outward boolean,
  ends text default null, kind text default 'merchant.trade', house uuid default '00000000-0000-7000-8000-0000000745aa',
  good text default null) returns text language sql as $$
  select format($s$select pg_temp.as_service($q$
    with entry as (insert into game.ledger_entries (world_id, kind) values ('01900000-0000-7000-8000-0000000745f0', %L) returning id),
    lines as (insert into game.ledger_lines (entry_id, account_id, amount)
      select id, %L::uuid, %s from entry union all select id, %L::uuid, %s from entry)
    insert into game.stock_ledger (world_id, good_id, quantity, from_inventory_id, from_system, to_inventory_id, to_system,
      kind, ledger_entry_id, merchant_offer_id)
    select '01900000-0000-7000-8000-0000000745f0', coalesce(%L, (select good_id from game.merchant_offers where id = %L)), %s,
      %L, %L, %L, %L, 'merchant.trade', id, %L from entry; set constraints all immediate$q$)$s$,
    kind, house, oboles, pg_temp.account(merchant), -oboles, good, offer, quantity,
    case when outward then stock end, case when not outward then coalesce(ends, 'merchant_import') end,
    case when not outward then stock end, case when outward then coalesce(ends, 'merchant_export') end, offer)
$$;
create function pg_temp.as_service(statement text) returns void language plpgsql as $$
begin
  perform set_config('role', 'oikos_service', true);
  execute statement;
  perform set_config('role', 'none', true);
end $$;
-- Vend 1 huile au marchand qui l'achète, ou achète 1 étain au marchand qui le vend, ou une variante.
create function pg_temp.sell(quantity bigint default 1, oboles bigint default null, offer uuid default '00000000-0000-7000-8000-0000000745e1',
  stock uuid default '00000000-0000-7000-8000-0000000745c1') returns text language sql as $$
  select pg_temp.trade(offer, stock, quantity, coalesce(oboles, 30 * quantity), 'faucet_merchant_purchases', true)
$$;
create function pg_temp.buy(quantity bigint default 1, oboles bigint default null) returns text language sql as $$
  select pg_temp.trade('00000000-0000-7000-8000-0000000745e2', '00000000-0000-7000-8000-0000000745c2', quantity,
    -coalesce(oboles, 40 * quantity), 'sink_merchant_sales', false)
$$;
create function pg_temp.refused(statement text, message text, description text) returns text language sql as $$
  select throws_ok(statement, '23001', message, description)
$$;
create function pg_temp.misshapen(statement text, description text) returns text language sql as $$
  select pg_temp.refused(statement, 'a merchant trade is paid by its own entry, between the house treasury and the merchant, at the posted price', description)
$$;
create function pg_temp.astray(statement text, description text) returns text language sql as $$
  select pg_temp.refused(statement, 'a merchant trade moves the good of its offer, its way, by its own entry', description)
$$;

-- Catalogue : un robinet qui peut devenir débiteur, un puits qui ne le peut pas, dans le monde à sa naissance.
select is((select string_agg(key || ':' || allow_negative, ' ' order by key) from game.system_account_kinds where key like '%merchant%'),
  'faucet_merchant_purchases:true sink_merchant_sales:false', 'robinet et puits des marchands au catalogue');
select ok(pg_temp.account('faucet_merchant_purchases') is not null and pg_temp.account('sink_merchant_sales') is not null,
  'chaque monde a les deux comptes');
select ok(not exists (select 1 from pg_roles r, unnest(array['game.check_merchant_stock_movement()', 'game.check_merchant_trade_entry()']) f
  where has_function_privilege(r.oid, f::regprocedure, 'execute') and r.rolname in ('anon', 'authenticated', 'oikos_service')),
  'personne n''exécute les gardes');

select throws_ok(pg_temp.buy(1), '23514', 'new row for relation "accounts" violates check constraint "accounts_no_overdraft"',
  'pas plus que la trésorerie');

-- Le marchand achète : le robinet paie la maison, l'huile quitte l'Archipel.
select lives_ok(pg_temp.sell(30), 'Alice vend 30 huiles au marchand');
select is(array[pg_temp.balance('00000000-0000-7000-8000-0000000745aa'), pg_temp.balance(pg_temp.account('faucet_merchant_purchases')),
  pg_temp.stock('00000000-0000-7000-8000-0000000745c1')], array[900, -900, 70]::bigint[], 'le robinet crée 900 oboles, 30 huiles sortent');
-- Le marchand vend : la maison paie le puits, l'étain entre.
select lives_ok(pg_temp.buy(5), 'Alice achète 5 étains au marchand');
select is(array[pg_temp.balance('00000000-0000-7000-8000-0000000745aa'), pg_temp.balance(pg_temp.account('sink_merchant_sales')),
  pg_temp.stock('00000000-0000-7000-8000-0000000745c2')], array[700, 200, 105]::bigint[], 'le puits détruit 200 oboles, 5 étains entrent');

-- Forme exacte de l'écriture, relue même après des contrôles différés forcés.
select pg_temp.misshapen(pg_temp.buy(1, 39), 'au prix affiché, ni moins');
select pg_temp.misshapen(pg_temp.buy(1, 41), 'ni plus');
select pg_temp.misshapen(pg_temp.trade('00000000-0000-7000-8000-0000000745e2', '00000000-0000-7000-8000-0000000745c2', 1, -40,
  'sink_market_tax', false), 'vers le puits du marchand');
select pg_temp.misshapen(pg_temp.trade('00000000-0000-7000-8000-0000000745e5', '00000000-0000-7000-8000-0000000745c4', 1, 36,
  'faucet_merchant_purchases', true, house => '00000000-0000-7000-8000-0000000745bb'), 'vers la trésorerie de la maison du stock');
select pg_temp.misshapen(replace(pg_temp.buy(2), 'set constraints all immediate',
  $i$set constraints all immediate; insert into game.ledger_lines (entry_id, account_id, amount)
    select ledger_entry_id, '00000000-0000-7000-8000-0000000745aa', l.amount from game.stock_ledger s, (values (-1), (1)) l (amount)
    where s.merchant_offer_id = '00000000-0000-7000-8000-0000000745e2' and s.quantity = 2$i$),
  'une paire de lignes ajoutée après les contrôles forcés est refusée');
select pg_temp.misshapen($$select pg_temp.as_service($q$with entry as (insert into game.ledger_entries (world_id, kind)
    values ('01900000-0000-7000-8000-0000000745f0', 'merchant.trade') returning id)
  insert into game.ledger_lines (entry_id, account_id, amount)
  select id, '00000000-0000-7000-8000-0000000745aa'::uuid, 30 from entry
  union all select entry.id, a.id, -30 from entry, game.accounts a
  where a.world_id = '01900000-0000-7000-8000-0000000745f0' and a.system_key = 'faucet_merchant_purchases';
  set constraints all immediate$q$)$$,
  'une écriture de marché sans mouvement');
select throws_ok(replace(pg_temp.trade('00000000-0000-7000-8000-0000000745e5', '00000000-0000-7000-8000-0000000745c4', 1, 36,
  'faucet_merchant_purchases', true), 'from entry; ', $i$from entry union all
    select '01900000-0000-7000-8000-0000000745f0'::uuid, 'wine', 1, '00000000-0000-7000-8000-0000000745c4'::uuid, null, null::uuid,
      'merchant_export', 'merchant.trade', id, '00000000-0000-7000-8000-0000000745e5'::uuid from entry; $i$),
  '23505', null, 'un mouvement par écriture de marché');

-- Hors escale, hors sens, hors bien, hors cité, hors écriture.
select pg_temp.refused(pg_temp.sell(offer => '00000000-0000-7000-8000-0000000745e3'), 'a merchant trades only during its visit', 'escale finie');
select pg_temp.refused(pg_temp.sell(offer => '00000000-0000-7000-8000-0000000745e4'), 'a merchant trades only during its visit', 'escale à venir');
select pg_temp.astray(pg_temp.trade('00000000-0000-7000-8000-0000000745e2', '00000000-0000-7000-8000-0000000745c2', 1, 40,
  'faucet_merchant_purchases', true), 'le marchand qui vend n''achète pas');
select pg_temp.astray(pg_temp.trade('00000000-0000-7000-8000-0000000745e2', '00000000-0000-7000-8000-0000000745c4', 1, -40,
  'sink_merchant_sales', false, good => 'wine'), 'ni un autre bien');
select pg_temp.astray(pg_temp.sell(stock => '00000000-0000-7000-8000-0000000745c3'), 'ni d''un stock d''une autre cité');
select pg_temp.astray(pg_temp.trade('00000000-0000-7000-8000-0000000745e1', '00000000-0000-7000-8000-0000000745c1', 1, 30,
  'faucet_merchant_purchases', true, kind => 'market.trade'), 'ni par une écriture d''une autre nature');
select pg_temp.astray(replace(pg_temp.sell(), $i$, 'merchant.trade', id,$i$, $i$, 'market.trade', id,$i$),
  'ni comme un mouvement d''une autre nature');
select pg_temp.astray(pg_temp.trade('00000000-0000-7000-8000-0000000745e5', '00000000-0000-7000-8000-0000000745c4', 1, 36,
  'faucet_merchant_purchases', true, 'consumption'), 'une offre ne sort que vers l''export');
select pg_temp.astray(pg_temp.trade('00000000-0000-7000-8000-0000000745e2', '00000000-0000-7000-8000-0000000745c2', 1, -40,
  'sink_merchant_sales', false, 'production'), 'et n''entre que depuis l''import');
select throws_ok($$insert into game.stock_ledger (world_id, good_id, quantity, from_inventory_id, to_system, kind)
  values ('01900000-0000-7000-8000-0000000745f0', 'olive_oil', 1, '00000000-0000-7000-8000-0000000745c1', 'merchant_export', 'merchant.trade')$$,
  '23514', null, 'l''export est rattaché à une offre');
select throws_ok($$insert into game.stock_ledger (world_id, good_id, quantity, from_system, to_inventory_id, kind)
  values ('01900000-0000-7000-8000-0000000745f0', 'olive_oil', 1, 'merchant_import', '00000000-0000-7000-8000-0000000745c1', 'merchant.trade')$$,
  '23514', null, 'l''import aussi');
select throws_ok($$insert into game.stock_ledger (world_id, good_id, quantity, from_system, to_inventory_id, kind)
  values ('01900000-0000-7000-8000-0000000745f0', 'olive_oil', 1, 'merchant_export', '00000000-0000-7000-8000-0000000745c1', 'merchant.trade')$$,
  '23514', null, 'rien ne revient de l''export');
select throws_ok($$insert into game.stock_ledger (world_id, good_id, quantity, from_inventory_id, to_system, kind)
  values ('01900000-0000-7000-8000-0000000745f0', 'olive_oil', 1, '00000000-0000-7000-8000-0000000745c1', 'merchant_import', 'merchant.trade')$$,
  '23514', null, 'rien ne part vers l''import');

-- Le reste de l'offre : 50 huiles en tout, dont 30 déjà servies.
select throws_ok(pg_temp.sell(21), '23514', 'a merchant offer serves at most its quantity', 'au plus le reste de l''offre');
select lives_ok(pg_temp.sell(20), 'tout le reste');
select throws_ok(pg_temp.sell(1), '23514', 'a merchant offer serves at most its quantity', 'une offre épuisée ne sert plus rien');

-- Une écriture qui n'est pas de la transaction du marché : la garde de datation des écritures est levée pour en forger
-- une sans identifiant de transaction, comme celles d'avant la migration 400. En dernier : aucun contrôle en attente.
set constraints all immediate;
alter table game.ledger_entries disable trigger ledger_entries_xact;
select pg_temp.astray($$with entry as (insert into game.ledger_entries (world_id, kind)
    values ('01900000-0000-7000-8000-0000000745f0', 'merchant.trade') returning id)
  insert into game.stock_ledger (world_id, good_id, quantity, from_inventory_id, to_system, kind, ledger_entry_id, merchant_offer_id)
  select '01900000-0000-7000-8000-0000000745f0', 'wine', 1, '00000000-0000-7000-8000-0000000745c4', 'merchant_export',
    'merchant.trade', id, '00000000-0000-7000-8000-0000000745e5' from entry$$, 'ni par une écriture d''une autre transaction');
alter table game.ledger_entries enable trigger ledger_entries_xact;

select * from finish();
rollback;
