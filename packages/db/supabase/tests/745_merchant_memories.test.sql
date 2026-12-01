begin;
select plan(15);

-- Mémoire des marchands PNJ (#745). Un monde à lui ; une escale en cours (le marchand achète de l'huile) et une finie,
-- posées gardes levées avec les contre-offres : Alice a conclu sur l'offre en cours ; Bob y a négocié sans accord.
-- Pendant l'escale finie, Alice a conclu après un refus ; Bob a conclu un marché d'une unité au tour 3 du jour 94,
-- puis essuyé un refus au jour 95.
insert into config.versions (id, payload) values ('00000000-0000-7000-8000-0000000c7452',
  '{"clock": {"tickMinutes": 10, "dailyCloseHour": 4, "timezone": "Europe/Paris", "seasonDays": 7}}');
insert into config.activations (version_id, activate_at) values ('00000000-0000-7000-8000-0000000c7452', now());
insert into game.worlds (id, slug, name) values ('01900000-0000-7000-8000-0000007452f0', 'memoires', 'Mémoires');
insert into game.cities (id, world_id, slug, name) values
  ('01900000-0000-7000-8000-0000007452f1', '01900000-0000-7000-8000-0000007452f0', 'kalliste', 'Kallistè');
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000007452aa', 'memoire-alice@example.test'),
  ('00000000-0000-4000-8000-0000007452bb', 'memoire-bob@example.test');
insert into game.houses (id, world_id, user_id, name, blazon) values
  ('00000000-0000-7000-8000-0000007452a1', '01900000-0000-7000-8000-0000007452f0', '00000000-0000-4000-8000-0000007452aa', 'Alcméonides', '{}'),
  ('00000000-0000-7000-8000-0000007452b1', '01900000-0000-7000-8000-0000007452f0', '00000000-0000-4000-8000-0000007452bb', 'Philaïdes', '{}');
set local session_replication_role = replica;
insert into game.merchant_visits (id, world_id, model, city_id, planned_day, start_day, end_day, starts_at, ends_at, seed) values
  ('00000000-0000-7000-8000-0000007452d1', '01900000-0000-7000-8000-0000007452f0', 'phoenician', '01900000-0000-7000-8000-0000007452f1',
   90, 98, 101, now() - interval '1 hour', now() + interval '1 day', repeat('ab', 32)),
  ('00000000-0000-7000-8000-0000007452d2', '01900000-0000-7000-8000-0000007452f0', 'phoenician', '01900000-0000-7000-8000-0000007452f1',
   90, 95, 96, now() - interval '2 days', now(), repeat('ab', 32));
insert into game.merchant_offers (id, world_id, visit_id, good_id, side, quantity, price_oboles) values
  ('00000000-0000-7000-8000-0000007452e1', '01900000-0000-7000-8000-0000007452f0', '00000000-0000-7000-8000-0000007452d1', 'olive_oil', 'buy', 50, 30),
  ('00000000-0000-7000-8000-0000007452e3', '01900000-0000-7000-8000-0000007452f0', '00000000-0000-7000-8000-0000007452d2', 'olive_oil', 'buy', 50, 30);
insert into game.merchant_counter_offers (world_id, house_id, offer_id, game_day, round, quantity, price_oboles,
  reserve_oboles, outcome, reply_oboles, ledger_entry_id) values
  ('01900000-0000-7000-8000-0000007452f0', '00000000-0000-7000-8000-0000007452a1', '00000000-0000-7000-8000-0000007452e1',
   100, 1, 1, 33, 33, 'accepted', null, game.uuid_v7()),
  ('01900000-0000-7000-8000-0000007452f0', '00000000-0000-7000-8000-0000007452b1', '00000000-0000-7000-8000-0000007452e1',
   100, 1, 1, 40, 33, 'refused', 31, null),
  ('01900000-0000-7000-8000-0000007452f0', '00000000-0000-7000-8000-0000007452a1', '00000000-0000-7000-8000-0000007452e3',
   95, 1, 1, 40, 31, 'refused', 30, null),
  ('01900000-0000-7000-8000-0000007452f0', '00000000-0000-7000-8000-0000007452a1', '00000000-0000-7000-8000-0000007452e3',
   95, 2, 1, 30, 31, 'accepted', null, game.uuid_v7()),
  ('01900000-0000-7000-8000-0000007452f0', '00000000-0000-7000-8000-0000007452b1', '00000000-0000-7000-8000-0000007452e3',
   94, 3, 1, 31, 31, 'accepted', null, game.uuid_v7()),
  ('01900000-0000-7000-8000-0000007452f0', '00000000-0000-7000-8000-0000007452b1', '00000000-0000-7000-8000-0000007452e3',
   95, 1, 1, 40, 31, 'refused', 30, null);
set local session_replication_role = origin;

create function pg_temp.as_service(statement text) returns void language plpgsql as $$
begin
  perform set_config('role', 'oikos_service', true);
  execute statement;
  perform set_config('role', 'none', true);
end $$;
create function pg_temp.remember(fact text, offer uuid default '00000000-0000-7000-8000-0000007452e1',
  house uuid default '00000000-0000-7000-8000-0000007452a1', model text default 'phoenician', day_shift int default 0)
returns text language sql as $$
  select format($s$select pg_temp.as_service($q$insert into game.merchant_memories (world_id, house_id, model, offer_id,
      fact, game_day) values ('01900000-0000-7000-8000-0000007452f0', %L, %L, %L, %L, game.game_day_at(now()) + %s)$q$)$s$,
    house, model, offer, fact, day_shift)
$$;
create function pg_temp.refused(statement text, message text, description text) returns text language sql as $$
  select throws_ok(statement, '23001', message, description)
$$;

select ok(not exists (select 1 from pg_roles r where has_function_privilege(r.oid, 'game.guard_merchant_memory()', 'execute')
  and r.rolname in ('anon', 'authenticated', 'oikos_service')), 'personne n''exécute la garde');

-- Un marché conclu suit une contre-offre acceptée de cette maison sur cette offre.
select lives_ok(pg_temp.remember('deal'), 'le marchand se souvient du marché d''Alice');
select throws_ok(pg_temp.remember('deal'), '23505', null, 'un fait de chaque sorte par maison et par offre');
select pg_temp.refused(pg_temp.remember('deal', house => '00000000-0000-7000-8000-0000007452b1'),
  'a merchant remembers what happened', 'Bob n''a rien conclu');
-- Un abandon : une escale finie où la maison a essuyé un refus après le dernier marché conclu sur cette offre.
select pg_temp.refused(pg_temp.remember('abandoned', house => '00000000-0000-7000-8000-0000007452b1'),
  'a merchant remembers what happened', 'l''escale où Bob négocie n''est pas finie');
select pg_temp.refused(pg_temp.remember('abandoned', offer => '00000000-0000-7000-8000-0000007452e3'),
  'a merchant remembers what happened', 'un refus suivi d''un marché n''est pas un abandon');
select lives_ok(pg_temp.remember('deal', offer => '00000000-0000-7000-8000-0000007452e3'), 'mais le marché d''Alice compte');
select pg_temp.refused(pg_temp.remember('abandoned', offer => '00000000-0000-7000-8000-0000007452e3',
  house => '00000000-0000-7000-8000-0000007452b1', model => 'delian'),
  'a merchant remembers now, under his own name', 'sous le nom du marchand de l''offre');
select pg_temp.refused(pg_temp.remember('abandoned', offer => '00000000-0000-7000-8000-0000007452e3',
  house => '00000000-0000-7000-8000-0000007452b1', day_shift => -1),
  'a merchant remembers now, under his own name', 'au jour de jeu courant');
select lives_ok(pg_temp.remember('abandoned', offer => '00000000-0000-7000-8000-0000007452e3',
  house => '00000000-0000-7000-8000-0000007452b1'),
  'le marché symbolique de Bob (tour 3 du jour 94) n''efface pas le refus du lendemain');
select lives_ok(pg_temp.remember('deal', offer => '00000000-0000-7000-8000-0000007452e3',
  house => '00000000-0000-7000-8000-0000007452b1'), 'le marché et l''abandon de Bob coexistent');
select throws_ok(pg_temp.remember('abandoned', offer => '00000000-0000-7000-8000-0000007452e3',
  house => '00000000-0000-7000-8000-0000007452b1'), '23505', null, 'un abandon par maison et par offre');
select is((select string_agg(fact || ':' || model, ' ' order by house_id, fact) from game.merchant_memories
  where world_id = '01900000-0000-7000-8000-0000007452f0'),
  'deal:phoenician deal:phoenician abandoned:phoenician deal:phoenician', 'quatre faits retenus');

-- Ni modification, ni suppression.
select throws_ok($$update game.merchant_memories set fact = 'deal'$$, '23001', null, 'la mémoire ne change pas');
select throws_ok($$delete from game.merchant_memories$$, '23001', null, 'ni ne s''efface');

select * from finish();
rollback;
