begin;
select plan(19);

-- Lectures des négociations avec les marchands PNJ (#745). Monde W : Alice et Bob, une escale en cours ; Alice et Bob y
-- ont fait chacun une contre-offre refusée, posée gardes levées ; la mémoire du marchand retient un marché d'Alice et un
-- abandon de Bob. Monde W2 : Carol, rien.
insert into game.worlds (id, slug, name) values
  ('01900000-0000-7000-8000-0000007451f0', 'negociations', 'W'),
  ('01900000-0000-7000-8000-0000007451e0', 'negociations-2', 'W2');
insert into game.cities (id, world_id, slug, name) values
  ('01900000-0000-7000-8000-0000007451f1', '01900000-0000-7000-8000-0000007451f0', 'kalliste', 'Kallistè');
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000007451aa', 'nego-alice@example.test'),
  ('00000000-0000-4000-8000-0000007451bb', 'nego-bob@example.test'),
  ('00000000-0000-4000-8000-0000007451cc', 'nego-carol@example.test');
insert into game.houses (id, world_id, user_id, name, blazon) values
  ('00000000-0000-7000-8000-0000007451a1', '01900000-0000-7000-8000-0000007451f0', '00000000-0000-4000-8000-0000007451aa', 'Alcméonides', '{}'),
  ('00000000-0000-7000-8000-0000007451b1', '01900000-0000-7000-8000-0000007451f0', '00000000-0000-4000-8000-0000007451bb', 'Philaïdes', '{}'),
  ('00000000-0000-7000-8000-0000007451c1', '01900000-0000-7000-8000-0000007451e0', '00000000-0000-4000-8000-0000007451cc', 'Bacchiades', '{}');
set local session_replication_role = replica;
insert into game.merchant_visits (id, world_id, model, city_id, planned_day, start_day, end_day, starts_at, ends_at, seed)
values ('00000000-0000-7000-8000-0000007451d1', '01900000-0000-7000-8000-0000007451f0', 'phoenician', '01900000-0000-7000-8000-0000007451f1',
  90, 98, 101, now() - interval '1 hour', now() + interval '1 day', repeat('ab', 32));
insert into game.merchant_offers (id, world_id, visit_id, good_id, side, quantity, price_oboles) values
  ('00000000-0000-7000-8000-0000007451e1', '01900000-0000-7000-8000-0000007451f0', '00000000-0000-7000-8000-0000007451d1', 'olive_oil', 'buy', 50, 30);
insert into game.merchant_counter_offers (id, world_id, house_id, offer_id, game_day, round, quantity, price_oboles,
  reserve_oboles, outcome, reply_oboles) values
  ('00000000-0000-7000-8000-000000745101', '01900000-0000-7000-8000-0000007451f0', '00000000-0000-7000-8000-0000007451a1',
   '00000000-0000-7000-8000-0000007451e1', 100, 1, 2, 35, 33, 'refused', 31),
  ('00000000-0000-7000-8000-000000745103', '01900000-0000-7000-8000-0000007451f0', '00000000-0000-7000-8000-0000007451b1',
   '00000000-0000-7000-8000-0000007451e1', 100, 1, 1, 40, 32, 'refused', 30);
insert into game.merchant_memories (world_id, house_id, model, offer_id, fact, game_day) values
  ('01900000-0000-7000-8000-0000007451f0', '00000000-0000-7000-8000-0000007451a1', 'phoenician', '00000000-0000-7000-8000-0000007451e1', 'deal', 100),
  ('01900000-0000-7000-8000-0000007451f0', '00000000-0000-7000-8000-0000007451b1', 'phoenician', '00000000-0000-7000-8000-0000007451e1', 'abandoned', 101);
set local session_replication_role = origin;

-- Droits, lus dans le catalogue : ni réserve, ni écriture ; aucune écriture d'un joueur.
select is(
  (select string_agg(table_name || '.' || column_name, ' ' order by table_name, column_name)
   from information_schema.column_privileges
   where table_schema = 'game' and table_name in ('merchant_counter_offers', 'merchant_memories') and grantee = 'authenticated'),
  'merchant_counter_offers.created_at merchant_counter_offers.game_day merchant_counter_offers.house_id merchant_counter_offers.id '
    || 'merchant_counter_offers.offer_id merchant_counter_offers.outcome merchant_counter_offers.price_oboles '
    || 'merchant_counter_offers.quantity merchant_counter_offers.reply_oboles merchant_counter_offers.round '
    || 'merchant_counter_offers.world_id merchant_memories.created_at merchant_memories.fact merchant_memories.game_day '
    || 'merchant_memories.house_id merchant_memories.id merchant_memories.model merchant_memories.offer_id merchant_memories.world_id',
  'un joueur lit ses contre-offres sans la réserve du marchand, et n''écrit rien : liste figée');
select is(
  (select count(*) from pg_class where relnamespace = 'public'::regnamespace and relkind = 'v'
     and relname in ('my_merchant_counter_offers', 'my_merchant_memories') and reloptions @> array['security_invoker=true']),
  2::bigint, 'les deux vues s''exécutent avec les droits de l''appelant');
select is(
  (select string_agg(distinct grantee || ':' || privilege_type, ' ') from information_schema.role_table_grants
   where table_schema = 'public' and table_name in ('my_merchant_counter_offers', 'my_merchant_memories')
     and grantee in ('anon', 'authenticated')),
  'authenticated:SELECT', 'lecture seule pour un joueur connecté, rien pour un visiteur');

set local role anon;
select throws_ok($$select * from public.my_merchant_counter_offers$$, '42501', null, 'un visiteur ne lit pas les négociations');
select throws_ok($$select * from public.my_merchant_memories$$, '42501', null, 'ni la mémoire des marchands');
reset role;

-- Alice.
set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-0000007451aa", "role": "authenticated"}';
select results_eq($$select round, quantity, price_oboles, outcome, reply_oboles from public.my_merchant_counter_offers$$,
  $$values (1, 2::bigint, 35::bigint, 'refused', 31::bigint)$$, 'Alice lit sa contre-offre et la réponse du marchand');
select is((select count(*) from game.merchant_counter_offers), 1::bigint, 'pas celle de Bob, même en lisant la table');
select results_eq($$select model, deals, abandons, last_day from public.my_merchant_memories$$,
  $$values ('phoenician', 1, 0, 100)$$, 'ce que le marchand retient d''elle');
select is((select count(*) from game.merchant_memories), 1::bigint, 'pas ce qu''il retient de Bob');
select throws_ok($$select reserve_oboles from game.merchant_counter_offers$$, '42501', null, 'la réserve du marchand est secrète');
select throws_ok($$select ledger_entry_id from game.merchant_counter_offers$$, '42501', null, 'l''écriture aussi');
select throws_ok($$insert into game.merchant_counter_offers (world_id, house_id, offer_id, game_day, round, quantity,
    price_oboles, reserve_oboles, outcome) values ('01900000-0000-7000-8000-0000007451f0', '00000000-0000-7000-8000-0000007451a1',
    '00000000-0000-7000-8000-0000007451e1', 100, 2, 1, 31, 31, 'refused')$$, '42501', null, 'un joueur ne fait pas de contre-offre à la main');
select throws_ok($$insert into game.merchant_memories (world_id, house_id, model, offer_id, fact, game_day)
  values ('01900000-0000-7000-8000-0000007451f0', '00000000-0000-7000-8000-0000007451b1', 'phoenician',
  '00000000-0000-7000-8000-0000007451e1', 'deal', 100)$$, '42501', null, 'ni n''écrit la mémoire d''un marchand');
select throws_ok($$delete from game.merchant_memories$$, '42501', null, 'ni ne l''efface');
reset role;

-- Bob.
set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-0000007451bb", "role": "authenticated"}';
select results_eq($$select house_id, price_oboles from public.my_merchant_counter_offers$$,
  $$values ('00000000-0000-7000-8000-0000007451b1'::uuid, 40::bigint)$$, 'Bob ne lit que la sienne');
select results_eq($$select deals, abandons from public.my_merchant_memories$$, $$values (0, 1)$$,
  'et que le marchand se souvient de son abandon');
select throws_ok($$update game.merchant_counter_offers set price_oboles = 1$$, '42501', null, 'il ne change aucune contre-offre');
reset role;

-- Carol, dans un autre monde.
set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-0000007451cc", "role": "authenticated"}';
select is((select count(*) from public.my_merchant_counter_offers) + (select count(*) from public.my_merchant_memories),
  0::bigint, 'Carol ne lit rien');
reset role;
select is((select count(*) from game.merchant_counter_offers where world_id = '01900000-0000-7000-8000-0000007451f0'), 2::bigint,
  'les deux contre-offres sont bien là');

select * from finish();
rollback;
