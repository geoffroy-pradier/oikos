begin;
select plan(32);

-- Dialogue avec les marchands PNJ (#746). Monde W : Alice et Bob, une escale en cours avec une offre d'huile. Monde W2 :
-- Carol et une escale à elle. Les escales sont posées gardes levées, comme pour les contre-offres (#745).
insert into game.worlds (id, slug, name) values
  ('01900000-0000-7000-8000-0000007460f0', 'dialogues', 'W'),
  ('01900000-0000-7000-8000-0000007460e0', 'dialogues-2', 'W2');
insert into game.cities (id, world_id, slug, name) values
  ('01900000-0000-7000-8000-0000007460f1', '01900000-0000-7000-8000-0000007460f0', 'kalliste', 'Kallistè'),
  ('01900000-0000-7000-8000-0000007460e1', '01900000-0000-7000-8000-0000007460e0', 'kalliste', 'Kallistè');
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000007460aa', 'dialogue-alice@example.test'),
  ('00000000-0000-4000-8000-0000007460bb', 'dialogue-bob@example.test'),
  ('00000000-0000-4000-8000-0000007460cc', 'dialogue-carol@example.test'),
  ('00000000-0000-4000-8000-0000007460dd', 'dialogue-dora@example.test');
insert into game.houses (id, world_id, user_id, name, blazon) values
  ('00000000-0000-7000-8000-0000007460a1', '01900000-0000-7000-8000-0000007460f0', '00000000-0000-4000-8000-0000007460aa', 'Alcméonides', '{}'),
  ('00000000-0000-7000-8000-0000007460b1', '01900000-0000-7000-8000-0000007460f0', '00000000-0000-4000-8000-0000007460bb', 'Philaïdes', '{}'),
  ('00000000-0000-7000-8000-0000007460c1', '01900000-0000-7000-8000-0000007460e0', '00000000-0000-4000-8000-0000007460cc', 'Néléides', '{}');
insert into config.versions (id, payload) values ('00000000-0000-7000-8000-0000000c7460',
  '{"clock": {"tickMinutes": 10, "dailyCloseHour": 4, "timezone": "Europe/Paris", "seasonDays": 7}}');
insert into config.activations (version_id, activate_at) values ('00000000-0000-7000-8000-0000000c7460', now());
insert into game.daily_closes (world_id, game_day, close_at, config_version_id) values
  ('01900000-0000-7000-8000-0000007460f0', 90, now() - interval '9 days', '00000000-0000-7000-8000-0000000c7460'),
  ('01900000-0000-7000-8000-0000007460e0', 90, now() - interval '9 days', '00000000-0000-7000-8000-0000000c7460');
alter table game.merchant_visits disable trigger merchant_visits_guard;
alter table game.merchant_offers disable trigger merchant_offers_guard;
insert into game.merchant_visits (id, world_id, model, city_id, planned_day, start_day, end_day, starts_at, ends_at, seed) values
  ('00000000-0000-7000-8000-0000007460d1', '01900000-0000-7000-8000-0000007460f0', 'phoenician', '01900000-0000-7000-8000-0000007460f1',
   90, 98, 101, now() - interval '1 hour', now() + interval '1 day', repeat('ab', 32)),
  ('00000000-0000-7000-8000-0000007460d2', '01900000-0000-7000-8000-0000007460e0', 'phoenician', '01900000-0000-7000-8000-0000007460e1',
   90, 98, 101, now() - interval '1 hour', now() + interval '1 day', repeat('ab', 32));
insert into game.merchant_offers (id, world_id, visit_id, good_id, side, quantity, price_oboles) values
  ('00000000-0000-7000-8000-0000007460e2', '01900000-0000-7000-8000-0000007460f0', '00000000-0000-7000-8000-0000007460d1', 'olive_oil', 'buy', 50, 30),
  ('00000000-0000-7000-8000-0000007460e3', '01900000-0000-7000-8000-0000007460f0', '00000000-0000-7000-8000-0000007460d1', 'wine', 'buy', 50, 30),
  ('00000000-0000-7000-8000-0000007460e4', '01900000-0000-7000-8000-0000007460e0', '00000000-0000-7000-8000-0000007460d2', 'olive_oil', 'buy', 50, 30);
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
-- Un dialogue écrit par le service pour la maison et l'offre donnés (Alice et l'huile par défaut).
create function pg_temp.write(body text = 'trois amphores à 10 oboles', house text = '00000000-0000-7000-8000-0000007460a1',
  offer text = '00000000-0000-7000-8000-0000007460e2', world text = '01900000-0000-7000-8000-0000007460f0') returns text language sql as $$
  select format($s$select pg_temp.as_service(%L)$s$, format(
    'insert into game.merchant_dialogues (world_id, house_id, offer_id, text) values (%L, %L, %L, %L)', world, house, offer, body))
$$;
create function pg_temp.answer(set_clause text, house text = '00000000-0000-7000-8000-0000007460a1',
  offer text = '00000000-0000-7000-8000-0000007460e2') returns text language sql as $$
  select format($s$select pg_temp.as_service(%L)$s$, format(
    'update game.merchant_dialogues set status = ''answered'', text = null, %s where house_id = %L and offer_id = %L and status = ''pending''',
    set_clause, house, offer))
$$;

-- Droits, lus dans le catalogue.
select ok((select relrowsecurity from pg_class where oid = 'game.merchant_dialogues'::regclass), 'règles par ligne actives');
select is(
  (select string_agg(policyname || ':' || cmd || ':' || array_to_string(roles, ','), ' ' order by policyname)
   from pg_policies where schemaname = 'game' and tablename = 'merchant_dialogues'),
  'merchant_dialogues_own:SELECT:authenticated service_all:ALL:oikos_service',
  'une règle de lecture pour les joueurs, aucune d''écriture');
select is(
  (select string_agg(privilege_type || ':' || column_name, ' ' order by privilege_type, column_name)
   from information_schema.column_privileges
   where table_schema = 'game' and table_name = 'merchant_dialogues' and grantee = 'oikos_service'
     and privilege_type in ('INSERT', 'UPDATE')),
  'INSERT:house_id INSERT:offer_id INSERT:text INSERT:world_id UPDATE:price_oboles UPDATE:quantity UPDATE:refusal UPDATE:reply '
  'UPDATE:status UPDATE:text',
  'le service inscrit sans choisir ni identifiant, ni état, ni date, puis ne change que la réponse');
select ok(not has_table_privilege('oikos_service', 'game.merchant_dialogues', 'delete')
  and not has_table_privilege('authenticated', 'game.merchant_dialogues', 'insert')
  and not has_table_privilege('authenticated', 'game.merchant_dialogues', 'update')
  and not has_table_privilege('authenticated', 'game.merchant_dialogues', 'delete')
  and not has_table_privilege('anon', 'game.merchant_dialogues', 'select'),
  'le service n''efface rien ; un joueur n''écrit rien ; un visiteur ne lit rien');
select is(
  (select string_agg(column_name, ' ' order by column_name) from information_schema.column_privileges
   where table_schema = 'game' and table_name = 'merchant_dialogues' and grantee = 'authenticated' and privilege_type = 'SELECT'),
  'answered_at created_at house_id id offer_id price_oboles quantity refusal reply status world_id',
  'un joueur lit tout sauf le texte : liste figée');
select is((select count(*) from pg_trigger where tgrelid = 'game.merchant_dialogues'::regclass and not tgisinternal), 2::bigint,
  'la garde et l''interdiction de vider sont posées');

-- Écriture : en attente, maintenant ; un seul dialogue en attente par maison et par offre.
select lives_ok(pg_temp.write(), 'le service inscrit le dialogue d''Alice sur l''offre d''huile');
select is((select status || ':' || text from game.merchant_dialogues), 'pending:trois amphores à 10 oboles',
  'il attend le moteur, texte gardé');
select throws_ok(pg_temp.write(), '23505', null, 'un second dialogue en attente de la même maison sur la même offre est refusé');
select lives_ok(pg_temp.write('du vin', offer => '00000000-0000-7000-8000-0000007460e3'), 'mais pas sur une autre offre');
select lives_ok(pg_temp.write('trois amphores', house => '00000000-0000-7000-8000-0000007460b1'), 'ni pour une autre maison');
select throws_ok(pg_temp.write('   '), '23514', null, 'un texte vide est refusé');
select throws_ok(pg_temp.write(repeat('a', 501), house => '00000000-0000-7000-8000-0000007460b1'), '23514', null,
  'un texte de plus de 500 caractères aussi');
select throws_ok(pg_temp.write(house => '00000000-0000-7000-8000-0000007460c1'), '23503', null,
  'une maison d''un autre monde que l''offre est refusée');
select throws_ok(pg_temp.write(offer => '00000000-0000-7000-8000-0000007460e4'), '23503', null,
  'un monde qui n''est pas celui de l''offre aussi');

-- Réponse : une fois, avec le texte effacé, soit une réplique et sa contre-offre, soit un refus.
select throws_ok(pg_temp.answer($$reply = 'Voyons cela.'$$), '23514', null, 'une réplique sans contre-offre est refusée');
select throws_ok(pg_temp.answer($$refusal = 'NO_OFFER', reply = 'Voyons cela.'$$), '23514', null, 'un refus avec une réplique aussi');
select throws_ok(pg_temp.answer($$refusal = 'RESERVE_TOO_LOW'$$), '23514', null, 'un code de refus hors de la liste aussi');
select throws_ok(pg_temp.answer($$reply = 'Voyons cela.', price_oboles = 10, quantity = 2000000$$), '23514', null,
  'une quantité hors des bornes de la commande aussi');
select throws_ok($$select pg_temp.as_service('update game.merchant_dialogues set status = ''answered'', reply = ''Voyons cela.'', price_oboles = 10,
    quantity = 3 where house_id = ''00000000-0000-7000-8000-0000007460b1''')$$, '23514', null, 'répondre sans effacer le texte est refusé');
select lives_ok(pg_temp.answer($$reply = 'Voyons cela.', price_oboles = 10, quantity = 3$$), 'la réponse d''Alice est inscrite');
select results_eq($$select status, text, reply, price_oboles, quantity, answered_at is not null from game.merchant_dialogues
    where house_id = '00000000-0000-7000-8000-0000007460a1' and offer_id = '00000000-0000-7000-8000-0000007460e2'$$,
  $$values ('answered', null::text, 'Voyons cela.', 10::bigint, 3::bigint, true)$$, 'texte effacé, contre-offre lue, date posée par la base');
select throws_ok($$select pg_temp.as_service('update game.merchant_dialogues set reply = ''Autre.'' where status = ''answered''')$$, '23001', null,
  'un dialogue répondu ne change plus');
select lives_ok(pg_temp.write(), 'et la maison peut en écrire un autre sur la même offre');

-- Lectures. Carol, du monde W2, a aussi écrit : aucune maison de W lit son message.
select lives_ok(pg_temp.write('trois amphores', house => '00000000-0000-7000-8000-0000007460c1',
  offer => '00000000-0000-7000-8000-0000007460e4', world => '01900000-0000-7000-8000-0000007460e0'), 'Carol écrit dans son monde');
select is((select count(*) from pg_class where relnamespace = 'public'::regnamespace and relkind = 'v'
    and relname = 'my_merchant_dialogues' and reloptions @> array['security_invoker=true']), 1::bigint,
  'la vue s''exécute avec les droits de l''appelant');
set local role anon;
select throws_ok($$select * from public.my_merchant_dialogues$$, '42501', null, 'un visiteur ne lit pas les dialogues');
reset role;
set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-0000007460aa", "role": "authenticated"}';
select is((select count(*) from public.my_merchant_dialogues), 3::bigint, 'Alice lit ses trois dialogues, pas celui de Bob');
select is((select count(*) from game.merchant_dialogues), 3::bigint, 'la table ne montre ni le message de Bob, ni celui de Carol, d''un autre monde');
select throws_ok($$select text from game.merchant_dialogues$$, '42501', null, 'le texte n''est jamais lisible');
select throws_ok($$insert into game.merchant_dialogues (world_id, house_id, offer_id, text) values
  ('01900000-0000-7000-8000-0000007460f0', '00000000-0000-7000-8000-0000007460a1', '00000000-0000-7000-8000-0000007460e2', 'x')$$,
  '42501', null, 'un joueur n''écrit pas de dialogue');
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-0000007460dd", "role": "authenticated"}';
select is((select count(*) from public.my_merchant_dialogues), 0::bigint, 'un compte sans maison ne lit rien');
reset role;

select * from finish();
rollback;
