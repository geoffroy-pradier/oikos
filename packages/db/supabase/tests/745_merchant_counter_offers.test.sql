begin;
select plan(31);

-- Contre-offres aux marchands PNJ (#745). Un monde à lui, une cité ; Alice a 100 huiles et un
-- stock d'étain et 10 vins à Kallistè, Bob rien. Escales à Kallistè, posées garde levée : en cours (le marchand achète
-- 50 huiles et 50 vins à 30, vend 20 étains à 40), finie (achat d'huile à 30) et à venir (achat d'huile à 30).
insert into config.versions (id, payload) values ('00000000-0000-7000-8000-0000000c7450',
  '{"clock": {"tickMinutes": 10, "dailyCloseHour": 4, "timezone": "Europe/Paris", "seasonDays": 7}}');
insert into config.activations (version_id, activate_at) values ('00000000-0000-7000-8000-0000000c7450', now());
insert into game.worlds (id, slug, name) values ('01900000-0000-7000-8000-0000007450f0', 'contre-offres', 'Contre-offres');
insert into game.cities (id, world_id, slug, name) values
  ('01900000-0000-7000-8000-0000007450f1', '01900000-0000-7000-8000-0000007450f0', 'kalliste', 'Kallistè');
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000007450aa', 'contre-alice@example.test'),
  ('00000000-0000-4000-8000-0000007450bb', 'contre-bob@example.test');
insert into game.houses (id, world_id, user_id, name, blazon) values
  ('00000000-0000-7000-8000-0000007450a1', '01900000-0000-7000-8000-0000007450f0', '00000000-0000-4000-8000-0000007450aa', 'Alcméonides', '{}'),
  ('00000000-0000-7000-8000-0000007450b1', '01900000-0000-7000-8000-0000007450f0', '00000000-0000-4000-8000-0000007450bb', 'Philaïdes', '{}');
insert into game.accounts (id, world_id, kind, house_id) values
  ('00000000-0000-7000-8000-0000007450aa', '01900000-0000-7000-8000-0000007450f0', 'house', '00000000-0000-7000-8000-0000007450a1'),
  ('00000000-0000-7000-8000-0000007450bb', '01900000-0000-7000-8000-0000007450f0', 'house', '00000000-0000-7000-8000-0000007450b1');
insert into game.inventories (id, world_id, house_id, city_id, good_id) values
  ('00000000-0000-7000-8000-0000007450c1', '01900000-0000-7000-8000-0000007450f0', '00000000-0000-7000-8000-0000007450a1', '01900000-0000-7000-8000-0000007450f1', 'olive_oil'),
  ('00000000-0000-7000-8000-0000007450c2', '01900000-0000-7000-8000-0000007450f0', '00000000-0000-7000-8000-0000007450a1', '01900000-0000-7000-8000-0000007450f1', 'tin'),
  ('00000000-0000-7000-8000-0000007450c3', '01900000-0000-7000-8000-0000007450f0', '00000000-0000-7000-8000-0000007450a1', '01900000-0000-7000-8000-0000007450f1', 'wine');
insert into game.stock_ledger (world_id, good_id, quantity, from_system, to_inventory_id, kind) values
  ('01900000-0000-7000-8000-0000007450f0', 'olive_oil', 100, 'production', '00000000-0000-7000-8000-0000007450c1', 'site.collect'),
  ('01900000-0000-7000-8000-0000007450f0', 'wine', 10, 'production', '00000000-0000-7000-8000-0000007450c3', 'site.collect');
-- 500 oboles pour Alice, du robinet de dotation.
with entry as (insert into game.ledger_entries (world_id, kind) values ('01900000-0000-7000-8000-0000007450f0', 'house.starting_grant') returning id)
insert into game.ledger_lines (entry_id, account_id, amount)
select entry.id, a.id, case when a.kind = 'house' then 500 else -500 end from entry, game.accounts a
where a.id = '00000000-0000-7000-8000-0000007450aa' or (a.world_id = '01900000-0000-7000-8000-0000007450f0' and a.system_key = 'faucet_starting_grant');
insert into game.daily_closes (world_id, game_day, close_at, config_version_id)
values ('01900000-0000-7000-8000-0000007450f0', 90, now() - interval '9 days', '00000000-0000-7000-8000-0000000c7450');
alter table game.merchant_visits disable trigger merchant_visits_guard;
alter table game.merchant_offers disable trigger merchant_offers_guard;
insert into game.merchant_visits (id, world_id, model, city_id, planned_day, start_day, end_day, starts_at, ends_at, seed) values
  ('00000000-0000-7000-8000-0000007450d1', '01900000-0000-7000-8000-0000007450f0', 'phoenician', '01900000-0000-7000-8000-0000007450f1',
   90, 98, 101, now() - interval '1 hour', now() + interval '1 day', repeat('ab', 32)),
  ('00000000-0000-7000-8000-0000007450d2', '01900000-0000-7000-8000-0000007450f0', 'phoenician', '01900000-0000-7000-8000-0000007450f1',
   90, 95, 96, now() - interval '2 days', now(), repeat('ab', 32)),
  ('00000000-0000-7000-8000-0000007450d3', '01900000-0000-7000-8000-0000007450f0', 'delian', '01900000-0000-7000-8000-0000007450f1',
   90, 99, 100, now() + interval '1 second', now() + interval '2 days', repeat('ab', 32));
insert into game.merchant_offers (id, world_id, visit_id, good_id, side, quantity, price_oboles) values
  ('00000000-0000-7000-8000-0000007450e1', '01900000-0000-7000-8000-0000007450f0', '00000000-0000-7000-8000-0000007450d1', 'olive_oil', 'buy', 50, 30),
  ('00000000-0000-7000-8000-0000007450e2', '01900000-0000-7000-8000-0000007450f0', '00000000-0000-7000-8000-0000007450d1', 'tin', 'sell', 20, 40),
  ('00000000-0000-7000-8000-0000007450e3', '01900000-0000-7000-8000-0000007450f0', '00000000-0000-7000-8000-0000007450d2', 'olive_oil', 'buy', 50, 30),
  ('00000000-0000-7000-8000-0000007450e4', '01900000-0000-7000-8000-0000007450f0', '00000000-0000-7000-8000-0000007450d3', 'olive_oil', 'buy', 50, 30),
  ('00000000-0000-7000-8000-0000007450e5', '01900000-0000-7000-8000-0000007450f0', '00000000-0000-7000-8000-0000007450d1', 'wine', 'buy', 50, 30);
set constraints game.merchant_visits_played_close immediate;
alter table game.merchant_visits enable trigger merchant_visits_guard;
alter table game.merchant_offers enable trigger merchant_offers_guard;
set constraints game.merchant_visits_played_close deferred;

create function pg_temp.as_service(statement text) returns void language plpgsql as $$
begin
  perform set_config('role', 'oikos_service', true);
  execute statement;
  perform set_config('role', 'none', true);
end $$;
create function pg_temp.balance(id uuid) returns bigint language sql as $$ select balance from game.accounts a where a.id = $1 $$;
create function pg_temp.system(key text) returns uuid language sql as $$
  select id from game.accounts where world_id = '01900000-0000-7000-8000-0000007450f0' and system_key = key
$$;
create function pg_temp.stock(id uuid) returns bigint language sql as $$ select quantity from game.inventories i where i.id = $1 $$;
-- Une contre-offre refusée (ou acceptée sans marché), sous le rôle de service.
create function pg_temp.counter(round int, price bigint, reserve bigint, outcome text default 'refused',
  reply bigint default null, offer uuid default '00000000-0000-7000-8000-0000007450e1',
  house uuid default '00000000-0000-7000-8000-0000007450a1', day_shift int default 0) returns text language sql as $$
  select format($s$select pg_temp.as_service($q$insert into game.merchant_counter_offers (world_id, house_id, offer_id,
      game_day, round, quantity, price_oboles, reserve_oboles, outcome, reply_oboles)
    values ('01900000-0000-7000-8000-0000007450f0', %L, %L, game.game_day_at(now()) + %s, %s, 1, %s, %s, %L, %s)$q$)$s$,
    house, offer, day_shift, round, price, reserve, outcome, coalesce(reply::text, 'null'))
$$;
-- Un marché conclu par une contre-offre acceptée : l'écriture (trésorerie de `account`, `paid` oboles reçues par la
-- maison, négatives si elle paie), le mouvement de `moved` unités, puis la contre-offre (`quantity` unités à `price`,
-- réserve `reserve`, maison `house`), contrôles différés (ou forcés juste avant elle, si `forced`), puis forcés.
create function pg_temp.deal(round int, quantity bigint, price bigint, reserve bigint, paid bigint, moved bigint,
  offer uuid default '00000000-0000-7000-8000-0000007450e1', house uuid default '00000000-0000-7000-8000-0000007450a1',
  account uuid default '00000000-0000-7000-8000-0000007450aa', moved_offer uuid default null, forced boolean default false)
returns text language sql as $$
  select format($s$select pg_temp.as_service($q$set constraints all deferred; do $d$
    declare entry uuid; buying boolean := (select side = 'buy' from game.merchant_offers where id = %L);
    begin
      insert into game.ledger_entries (world_id, kind) values ('01900000-0000-7000-8000-0000007450f0', 'merchant.trade')
        returning id into entry;
      insert into game.ledger_lines (entry_id, account_id, amount)
      select entry, %L, %s union all
      select entry, a.id, -(%s) from game.accounts a where a.world_id = '01900000-0000-7000-8000-0000007450f0'
        and a.system_key = case when buying then 'faucet_merchant_purchases' else 'sink_merchant_sales' end;
      insert into game.stock_ledger (world_id, good_id, quantity, from_inventory_id, from_system, to_inventory_id,
        to_system, kind, ledger_entry_id, merchant_offer_id)
      select '01900000-0000-7000-8000-0000007450f0', o.good_id, %s,
        case when buying then i.id end, case when not buying then 'merchant_import' end,
        case when not buying then i.id end, case when buying then 'merchant_export' end, 'merchant.trade', entry, o.id
      from game.merchant_offers o join game.inventories i on i.house_id = '00000000-0000-7000-8000-0000007450a1'
        and i.good_id = o.good_id where o.id = %L;
      %s
      insert into game.merchant_counter_offers (world_id, house_id, offer_id, game_day, round, quantity, price_oboles,
        reserve_oboles, outcome, ledger_entry_id)
      values ('01900000-0000-7000-8000-0000007450f0', %L, %L, game.game_day_at(now()), %s, %s, %s, %s, 'accepted', entry);
    end $d$; set constraints all immediate$q$)$s$,
    offer, account, paid, paid, moved, coalesce(moved_offer, offer),
    case when forced then 'set constraints all immediate;' else '' end, house, offer, round, quantity, price, reserve)
$$;
create function pg_temp.refused(statement text, message text, description text) returns text language sql as $$
  select throws_ok(statement, '23001', message, description)
$$;
create function pg_temp.misshapen(statement text, description text) returns text language sql as $$
  select pg_temp.refused(statement, 'a merchant trade is paid by its own entry, between the house treasury and the merchant, at the posted price', description)
$$;
create function pg_temp.answer(statement text, description text) returns text language sql as $$
  select pg_temp.refused(statement, 'a merchant answers within his reserve, never past his posted price', description)
$$;
select ok(not exists (select 1 from pg_roles r, unnest(array['game.guard_merchant_counter_offer()']) f
  where has_function_privilege(r.oid, f::regprocedure, 'execute') and r.rolname in ('anon', 'authenticated', 'oikos_service')),
  'personne n''exécute la garde');

-- Tours : le premier du jour, puis le suivant, jamais un tour sauté ni rejoué.
select lives_ok(pg_temp.counter(1, 35, 33, reply => 31), 'Alice propose 35, le marchand répond 31');
select pg_temp.refused(pg_temp.counter(1, 35, 33, reply => 31), 'a counter-offer follows the last round of the day', 'un tour ne se rejoue pas');
select pg_temp.refused(pg_temp.counter(3, 35, 33), 'a counter-offer follows the last round of the day', 'ni ne se saute');
select pg_temp.refused(pg_temp.counter(1, 35, 33, reply => 31, day_shift => 1),
  'a counter-offer is made now, during the visit, on the current game day', 'au jour de jeu courant');
select lives_ok(pg_temp.counter(1, 35, 38, offer => '00000000-0000-7000-8000-0000007450e2', reply => 39),
  'les tours se comptent par offre');
select lives_ok(pg_temp.counter(1, 35, 33, reply => 30, house => '00000000-0000-7000-8000-0000007450b1'),
  'et par maison');
select pg_temp.refused(pg_temp.counter(1, 35, 33, offer => '00000000-0000-7000-8000-0000007450e3'),
  'a counter-offer is made now, during the visit, on the current game day', 'pas après l''escale');
select pg_temp.refused(pg_temp.counter(1, 35, 33, offer => '00000000-0000-7000-8000-0000007450e4'),
  'a counter-offer is made now, during the visit, on the current game day', 'ni avant');

-- La réserve ne franchit pas le prix affiché ; la réponse suit la réserve ; le prix suivant reste entre les deux.
select pg_temp.answer(pg_temp.counter(2, 35, 29), 'qui achète ne tient pas de réserve sous son prix affiché');
select pg_temp.answer(pg_temp.counter(2, 35, 41, offer => '00000000-0000-7000-8000-0000007450e2'),
  'qui vend, pas au-dessus');
select pg_temp.answer(pg_temp.counter(2, 33, 33), 'une contre-offre dans la réserve n''est pas refusée');
select pg_temp.answer(pg_temp.counter(2, 39, 38, offer => '00000000-0000-7000-8000-0000007450e2'),
  'au-dessus de la réserve d''un marchand qui vend non plus');
select pg_temp.answer(pg_temp.counter(2, 35, 33, reply => 29), 'un prix suivant pas sous le prix affiché');
select pg_temp.answer(pg_temp.counter(2, 35, 33, reply => 34), 'ni au-delà de la réserve');
select throws_ok(pg_temp.counter(2, 33, 33, 'accepted'), '23514', null, 'une contre-offre acceptée porte son marché');
select lives_ok(pg_temp.counter(2, 35, 33), 'au dernier tour, pas de prix suivant');

-- Marché conclu au prix de la contre-offre : le robinet paie 33 × 2 au lieu de 30 × 2.
select lives_ok(pg_temp.deal(3, 2, 33, 33, 66, 2), 'Alice cède 2 huiles à 33');
select is(array[pg_temp.balance('00000000-0000-7000-8000-0000007450aa'), pg_temp.balance(pg_temp.system('faucet_merchant_purchases')),
  pg_temp.stock('00000000-0000-7000-8000-0000007450c1')], array[566, -66, 98]::bigint[], 'le robinet paie le prix convenu, 2 huiles sortent');
select lives_ok(pg_temp.deal(2, 1, 38, 38, -38, 1, offer => '00000000-0000-7000-8000-0000007450e2'), 'Alice achète 1 étain à 38');
select is(array[pg_temp.balance('00000000-0000-7000-8000-0000007450aa'), pg_temp.balance(pg_temp.system('sink_merchant_sales')),
  pg_temp.stock('00000000-0000-7000-8000-0000007450c2')], array[528, 38, 1]::bigint[], 'le puits encaisse le prix convenu, l''étain entre');
-- Une écriture qui ne paie pas le prix de la contre-offre, ni la bonne maison, ni la quantité de son mouvement.
select pg_temp.refused(pg_temp.deal(4, 1, 33, 33, 30, 1), 'an accepted counter-offer carries its own trade',
  'au prix affiché alors que la contre-offre dit 33 : refusé');
select pg_temp.refused(pg_temp.deal(4, 1, 33, 33, 66, 1), 'an accepted counter-offer carries its own trade',
  'ni un montant qui n''est pas le prix × la quantité convenus');
select pg_temp.refused(pg_temp.deal(2, 1, 33, 33, 33, 1, house => '00000000-0000-7000-8000-0000007450b1'),
  'an accepted counter-offer carries its own trade', 'la contre-offre de Bob ne porte pas le marché d''Alice');
select pg_temp.misshapen(pg_temp.deal(2, 2, 33, 33, 66, 2, house => '00000000-0000-7000-8000-0000007450b1',
  account => '00000000-0000-7000-8000-0000007450bb'), 'ni le stock d''Alice payé à Bob');
select pg_temp.refused(pg_temp.deal(4, 2, 33, 33, 66, 3), 'an accepted counter-offer carries its own trade',
  'ni un mouvement d''une autre quantité');
select pg_temp.refused(pg_temp.deal(4, 1, 30, 33, 30, 1, moved_offer => '00000000-0000-7000-8000-0000007450e5', forced => true),
  'an accepted counter-offer carries its own trade',
  'contrôles forcés avant elle, elle ne reprend pas le marché au prix affiché d''une autre offre');
select pg_temp.refused(pg_temp.deal(4, 1, 33, 33, 33, 1, moved_offer => '00000000-0000-7000-8000-0000007450e5'),
  'an accepted counter-offer carries its own trade',
  'ni le vin d''une autre offre au prix convenu pour l''huile');
-- Le marché au prix affiché, sans contre-offre, reste admis (code précédent).
select lives_ok($$select pg_temp.as_service($q$set constraints all deferred; do $d$ declare entry uuid; begin
    insert into game.ledger_entries (world_id, kind) values ('01900000-0000-7000-8000-0000007450f0', 'merchant.trade') returning id into entry;
    insert into game.ledger_lines (entry_id, account_id, amount) select entry, '00000000-0000-7000-8000-0000007450aa', 30
      union all select entry, a.id, -30 from game.accounts a
      where a.world_id = '01900000-0000-7000-8000-0000007450f0' and a.system_key = 'faucet_merchant_purchases';
    insert into game.stock_ledger (world_id, good_id, quantity, from_inventory_id, to_system, kind, ledger_entry_id, merchant_offer_id)
    values ('01900000-0000-7000-8000-0000007450f0', 'olive_oil', 1, '00000000-0000-7000-8000-0000007450c1', 'merchant_export',
      'merchant.trade', entry, '00000000-0000-7000-8000-0000007450e1');
  end $d$; set constraints all immediate$q$)$$, 'le marché au prix affiché reste admis');

-- Ni modification, ni suppression.
select throws_ok($$update game.merchant_counter_offers set price_oboles = 1$$, '23001', null, 'une contre-offre ne change pas');
select throws_ok($$delete from game.merchant_counter_offers$$, '23001', null, 'ni ne s''efface');

select * from finish();
rollback;
