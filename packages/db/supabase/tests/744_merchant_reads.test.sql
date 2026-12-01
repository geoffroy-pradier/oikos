begin;
select plan(23);

-- Lectures des escales des marchands PNJ (#744). Monde W : Alice et Bob, une escale en cours (achat de 50 huiles à 30,
-- vente de 20 étains à 40), une finie, une à venir ; monde W2 : Carol, une escale en cours. Alice a vendu 30 huiles et
-- acheté 5 étains au marchand.
insert into config.versions (id, payload) values
  ('00000000-0000-7000-8000-00000000c746', '{"clock": {"dailyCloseHour": 4, "timezone": "Europe/Paris", "seasonDays": 7}}');
insert into game.worlds (id, slug, name) values
  ('01900000-0000-7000-8000-0000000746f0', 'escales-lues', 'W'),
  ('01900000-0000-7000-8000-0000000746e0', 'escales-lues-2', 'W2');
insert into game.cities (id, world_id, slug, name) values
  ('01900000-0000-7000-8000-0000000746f1', '01900000-0000-7000-8000-0000000746f0', 'kalliste', 'Kallistè'),
  ('01900000-0000-7000-8000-0000000746e1', '01900000-0000-7000-8000-0000000746e0', 'kalliste', 'Kallistè');
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000000746aa', 'lues-alice@example.test'),
  ('00000000-0000-4000-8000-0000000746bb', 'lues-bob@example.test'),
  ('00000000-0000-4000-8000-0000000746cc', 'lues-carol@example.test');
insert into game.houses (id, world_id, user_id, name, blazon) values
  ('00000000-0000-7000-8000-0000000746a1', '01900000-0000-7000-8000-0000000746f0', '00000000-0000-4000-8000-0000000746aa', 'Alcméonides', '{}'),
  ('00000000-0000-7000-8000-0000000746b1', '01900000-0000-7000-8000-0000000746f0', '00000000-0000-4000-8000-0000000746bb', 'Philaïdes', '{}'),
  ('00000000-0000-7000-8000-0000000746c1', '01900000-0000-7000-8000-0000000746e0', '00000000-0000-4000-8000-0000000746cc', 'Bacchiades', '{}');
insert into game.accounts (id, world_id, kind, house_id) values
  ('00000000-0000-7000-8000-0000000746aa', '01900000-0000-7000-8000-0000000746f0', 'house', '00000000-0000-7000-8000-0000000746a1');
insert into game.inventories (id, world_id, house_id, city_id, good_id) values
  ('00000000-0000-7000-8000-0000000746c1', '01900000-0000-7000-8000-0000000746f0', '00000000-0000-7000-8000-0000000746a1', '01900000-0000-7000-8000-0000000746f1', 'olive_oil'),
  ('00000000-0000-7000-8000-0000000746c2', '01900000-0000-7000-8000-0000000746f0', '00000000-0000-7000-8000-0000000746a1', '01900000-0000-7000-8000-0000000746f1', 'tin');
insert into game.stock_ledger (world_id, good_id, quantity, from_system, to_inventory_id, kind)
values ('01900000-0000-7000-8000-0000000746f0', 'olive_oil', 100, 'production', '00000000-0000-7000-8000-0000000746c1', 'site.collect');
insert into game.daily_closes (world_id, game_day, close_at, config_version_id) values
  ('01900000-0000-7000-8000-0000000746f0', 90, now() - interval '9 days', '00000000-0000-7000-8000-00000000c746'),
  ('01900000-0000-7000-8000-0000000746e0', 90, now() - interval '9 days', '00000000-0000-7000-8000-00000000c746');
alter table game.merchant_visits disable trigger merchant_visits_guard;
alter table game.merchant_offers disable trigger merchant_offers_guard;
insert into game.merchant_visits (id, world_id, model, city_id, planned_day, start_day, end_day, starts_at, ends_at, seed) values
  ('00000000-0000-7000-8000-0000000746d1', '01900000-0000-7000-8000-0000000746f0', 'phoenician', '01900000-0000-7000-8000-0000000746f1',
   90, 98, 101, now() - interval '1 hour', now() + interval '1 day', repeat('ab', 32)),
  ('00000000-0000-7000-8000-0000000746d2', '01900000-0000-7000-8000-0000000746f0', 'cretan', '01900000-0000-7000-8000-0000000746f1',
   90, 95, 96, now() - interval '2 days', now(), repeat('ab', 32)),
  ('00000000-0000-7000-8000-0000000746d3', '01900000-0000-7000-8000-0000000746f0', 'delian', '01900000-0000-7000-8000-0000000746f1',
   90, 99, 100, now() + interval '1 second', now() + interval '2 days', repeat('ab', 32)),
  ('00000000-0000-7000-8000-0000000746d4', '01900000-0000-7000-8000-0000000746e0', 'egyptian', '01900000-0000-7000-8000-0000000746e1',
   90, 98, 101, now() - interval '1 hour', now() + interval '1 day', repeat('ab', 32));
insert into game.merchant_offers (id, world_id, visit_id, good_id, side, quantity, price_oboles)
select ('00000000-0000-7000-8000-0000000746' || v || o)::uuid, w, ('00000000-0000-7000-8000-0000000746d' || v)::uuid, g, s, 50, p
from (values ('01900000-0000-7000-8000-0000000746f0'::uuid, '1'), ('01900000-0000-7000-8000-0000000746f0', '2'),
             ('01900000-0000-7000-8000-0000000746f0', '3'), ('01900000-0000-7000-8000-0000000746e0', '4')) x (w, v),
     (values ('e', 'olive_oil', 'buy', 30), ('f', 'tin', 'sell', 40)) y (o, g, s, p);
set constraints game.merchant_visits_played_close immediate;
alter table game.merchant_visits enable trigger merchant_visits_guard;
alter table game.merchant_offers enable trigger merchant_offers_guard;
set constraints game.merchant_visits_played_close deferred;
-- Les deux marchés d'Alice, au prix affiché, comme les écrit la commande.
create function pg_temp.trade(offer uuid, stock uuid, units bigint, oboles bigint, merchant text, outward boolean)
returns void language sql as $$
  with entry as (insert into game.ledger_entries (world_id, kind)
                 values ('01900000-0000-7000-8000-0000000746f0', 'merchant.trade') returning id),
  lines as (insert into game.ledger_lines (entry_id, account_id, amount)
    select entry.id, a.id, case when a.kind = 'house' then oboles else -oboles end from entry, game.accounts a
    where a.id = '00000000-0000-7000-8000-0000000746aa' or (a.world_id = '01900000-0000-7000-8000-0000000746f0' and a.system_key = merchant))
  insert into game.stock_ledger (world_id, good_id, quantity, from_inventory_id, from_system, to_inventory_id, to_system, kind,
    ledger_entry_id, merchant_offer_id)
  select '01900000-0000-7000-8000-0000000746f0', o.good_id, units, case when outward then stock end,
    case when not outward then 'merchant_import' end, case when not outward then stock end,
    case when outward then 'merchant_export' end, 'merchant.trade', entry.id, offer
  from entry, game.merchant_offers o where o.id = offer
$$;
select pg_temp.trade('00000000-0000-7000-8000-00000007461e', '00000000-0000-7000-8000-0000000746c1', 30, 900, 'faucet_merchant_purchases', true);
select pg_temp.trade('00000000-0000-7000-8000-00000007461f', '00000000-0000-7000-8000-0000000746c2', 5, -200, 'sink_merchant_sales', false);
set constraints all immediate;

-- Droits, lus dans le catalogue.
select is(
  (select string_agg(table_name || '.' || column_name, ' ' order by table_name, column_name)
   from information_schema.column_privileges
   where table_schema = 'game' and table_name in ('merchant_visits', 'merchant_offers') and grantee = 'authenticated'),
  'merchant_offers.good_id merchant_offers.id merchant_offers.price_oboles merchant_offers.quantity merchant_offers.side '
    || 'merchant_offers.visit_id merchant_offers.world_id merchant_visits.city_id merchant_visits.end_day '
    || 'merchant_visits.ends_at merchant_visits.id merchant_visits.model merchant_visits.start_day merchant_visits.starts_at '
    || 'merchant_visits.world_id',
  'un joueur lit les escales sans graine ni jour de planification, et n''écrit rien : liste figée');
select ok(not has_function_privilege('anon', 'game.merchant_offer_served(uuid)', 'execute')
  and not has_function_privilege('oikos_service', 'game.merchant_offer_served(uuid)', 'execute'),
  'le reste d''une offre ne se lit que par un joueur connecté');

set local role anon;
select throws_ok($$select * from public.merchant_visits$$, '42501', null, 'un visiteur ne lit pas les escales');
select throws_ok($$select * from public.merchant_offers$$, '42501', null, 'ni les offres');
reset role;

-- Bob, dans le monde W.
set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-0000000746bb", "role": "authenticated"}';
select results_eq($$select model from public.merchant_visits$$, $$values ('phoenician')$$,
  'un joueur lit les escales en cours de son monde, ni finies, ni à venir, ni d''un autre monde');
select results_eq($$select good_id, side, price_oboles, quantity, remaining from public.merchant_offers order by side$$,
  $$values ('olive_oil', 'buy', 30::bigint, 50::bigint, 20::bigint), ('tin', 'sell', 40::bigint, 50::bigint, 45::bigint)$$,
  'et leurs offres, avec ce qui en reste, sans savoir qui a pris quoi');
select is((select count(*) from game.merchant_offers), 2::bigint, 'ni en lisant la table elle-même');
select is(game.merchant_offer_served('00000000-0000-7000-8000-00000007461e'), 30::bigint, 'ce qu''une offre lisible a servi');
select is(array[game.merchant_offer_served('00000000-0000-7000-8000-00000007462e'),
                game.merchant_offer_served('00000000-0000-7000-8000-00000007463e'),
                game.merchant_offer_served('00000000-0000-7000-8000-00000007464e')], array[null, null, null]::bigint[],
  'rien sur une offre finie, à venir ou d''un autre monde');
select throws_ok($$select seed from game.merchant_visits$$, '42501', null, 'la graine d''une escale est illisible');
select throws_ok($$select planned_day from game.merchant_visits$$, '42501', null, 'son jour de planification aussi');
select throws_ok($$select merchant_offer_id from game.stock_ledger$$, '42501', null, 'le journal des stocks aussi');
select throws_ok($$insert into game.merchant_visits (world_id, model, city_id, planned_day, start_day, end_day, starts_at, ends_at, seed)
  values ('01900000-0000-7000-8000-0000000746f0', 'forged', '01900000-0000-7000-8000-0000000746f1', 90, 98, 99, now(), now() + interval '1 day',
  repeat('ab', 32))$$, '42501', null, 'un joueur ne planifie pas d''escale');
select throws_ok($$update game.merchant_offers set price_oboles = 1$$, '42501', null, 'ni ne change un prix affiché');
select throws_ok($$delete from game.merchant_offers$$, '42501', null, 'ni ne retire une offre');
select is((select count(*) from public.my_cash_flows where house_id = '00000000-0000-7000-8000-0000000746a1'), 0::bigint,
  'ni les comptes d''Alice');
reset role;

-- Carol, dans le monde W2.
set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-0000000746cc", "role": "authenticated"}';
select results_eq($$select model from public.merchant_visits$$, $$values ('egyptian')$$, 'Carol ne lit que son monde');
select results_eq($$select remaining from public.merchant_offers where good_id = 'olive_oil'$$, $$values (50::bigint)$$,
  'et le reste de ses offres');
select is(game.merchant_offer_served('00000000-0000-7000-8000-00000007461e'), null, 'rien du monde W');
reset role;

-- Alice : ses marchés sont des ventes et des achats d'exploitation, au montant de l'écriture.
set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-0000000746aa", "role": "authenticated"}';
select results_eq($$select account, nature, amount from public.my_cash_flows order by nature$$,
  $$values ('treasury', 'purchases', -200::bigint), ('treasury', 'sales', 900::bigint)$$,
  'le marchand qui achète fait une vente, celui qui vend un achat');
select results_eq($$select sales, purchases, taxes, operating_result, other from public.my_income_statement$$,
  $$values (900::bigint, -200::bigint, 0::bigint, 700::bigint, 0::bigint)$$, 'dans l''exploitation, sans taxe');
select results_eq($$select model from public.merchant_visits$$, $$values ('phoenician')$$, 'Alice lit la même escale que Bob');
reset role;
select is((select balance from game.accounts where id = '00000000-0000-7000-8000-0000000746aa'), 700::bigint,
  'les comptes suivent le grand livre');

select * from finish();
rollback;
