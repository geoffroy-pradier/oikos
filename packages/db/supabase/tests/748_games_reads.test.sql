begin;
select plan(18);

-- Jeux de l'Olympiade (#748) : scores d'une Olympiade et vues publiques du palmarès et des titres. Clôture à 4 h, heure
-- de Paris : le 10 novembre 2026 est le jour de jeu 20767. L'Olympiade lue va du jour 20767 au jour 20768, soit du
-- 10 novembre 4 h au 12 novembre 4 h, exclu. Un monde à lui (deux cités, Kallistè k et Halos h) : Alice (a), Bob (b),
-- Phédon (f), exclu, et Eudore (e), maison PNJ. Dion (d) joue dans un autre monde.
insert into config.versions (id, payload) values
  ('00000000-0000-7000-8000-00000000c748', '{"clock": {"dailyCloseHour": 4, "timezone": "Europe/Paris", "seasonDays": 7}}');
insert into config.activations (version_id, activate_at) values ('00000000-0000-7000-8000-00000000c748', now());
insert into game.worlds (id, slug, name) values
  ('01900000-0000-7000-8000-0000000748f0', 'jeux', 'Jeux'), ('01900000-0000-7000-8000-0000000748f9', 'ailleurs', 'Ailleurs');
insert into game.cities (id, world_id, slug, name, created_at) values
  ('01900000-0000-7000-8000-0000000748c1', '01900000-0000-7000-8000-0000000748f0', 'kalliste', 'Kallistè', now() - interval '1 day'),
  ('01900000-0000-7000-8000-0000000748c2', '01900000-0000-7000-8000-0000000748f0', 'halos', 'Halos', now());
insert into auth.users (id, email)
select ('00000000-0000-4000-8000-0000000748a' || n)::uuid, 'jeux-' || n || '@example.test' from unnest(array['a', 'b', 'd', 'f', '8', '9']) n;
insert into game.houses (id, world_id, user_id, name, blazon, kind, created_at)
select ('00000000-0000-7000-8000-0000000748' || n || '1')::uuid, ('01900000-0000-7000-8000-0000000748' || w)::uuid,
       case when kind = 'npc' then null else ('00000000-0000-4000-8000-0000000748a' || n)::uuid end, 'Maison ' || n, '{}', kind,
       now() - age * interval '1 day'
from (values ('a', 'f0', 'player', 9), ('b', 'f0', 'player', 5), ('f', 'f0', 'player', 3), ('e', 'f0', 'npc', 2),
             ('d', 'f9', 'player', 1)) h (n, w, kind, age);
insert into game.accounts (id, world_id, kind, house_id)
select ('00000000-0000-7000-8000-0000000748' || n || 'a')::uuid, w, 'house', ('00000000-0000-7000-8000-0000000748' || n || '1')::uuid
from (values ('a', '01900000-0000-7000-8000-0000000748f0'::uuid), ('b', '01900000-0000-7000-8000-0000000748f0'),
             ('f', '01900000-0000-7000-8000-0000000748f0'), ('e', '01900000-0000-7000-8000-0000000748f0'),
             ('d', '01900000-0000-7000-8000-0000000748f9')) h (n, w);
insert into admin.sanctions (user_id, kind, reason, author_id, validated_by) values
  ('00000000-0000-4000-8000-0000000748af', 'ban', 'Fraude', '00000000-0000-4000-8000-0000000748a8', '00000000-0000-4000-8000-0000000748a9');

create function pg_temp.sys(key text) returns uuid language sql as $$
  select id from game.accounts where world_id = '01900000-0000-7000-8000-0000000748f0' and system_key = key
$$;
create function pg_temp.treasury(city text) returns uuid language sql as $$
  select id from game.accounts where kind = 'treasury' and not npc_purse and bank_id is null and league_id is null
    and city_id = ('01900000-0000-7000-8000-0000000748' || city)::uuid
$$;
-- Une écriture datée de deux lignes : `amount` oboles de `source` à `payee`. Les contrôles différés ne jouent pas : le
-- test ne valide rien.
create function pg_temp.post(kind text, at timestamptz, source uuid, payee uuid, amount bigint) returns void language sql as $$
  with entry as (insert into game.ledger_entries (world_id, kind, created_at)
                 values ('01900000-0000-7000-8000-0000000748f0', kind, at) returning id)
  insert into game.ledger_lines (entry_id, account_id, amount)
  select id, payee, amount from entry union all select id, source, -amount from entry
$$;
create function pg_temp.house(n text) returns uuid language sql as $$ select ('00000000-0000-7000-8000-0000000748' || n || 'a')::uuid $$;
create function pg_temp.scores() returns text language sql as $$
  select string_agg(format('%s:%s:%s:%s%s%s', event, coalesce(right(house_id::text, 2), right(city_id::text, 2)), score, seniority,
                           case when npc then ':npc' else '' end, case when excluded then ':excluded' else '' end), ' ')
  from game.games_scores('01900000-0000-7000-8000-0000000748f0', 20767, 20768)
$$;

-- Résultat d'exploitation : ventes moins charges courantes, dans l'Olympiade seulement, bornes à la clôture comprises.
select pg_temp.post('npc.purchase', '2026-11-10 03:59:59+01', pg_temp.sys('faucet_npc_purchases'), pg_temp.house('a'), 1000);
select pg_temp.post('npc.purchase', '2026-11-10 04:00+01', pg_temp.sys('faucet_npc_purchases'), pg_temp.house('a'), 300);
select pg_temp.post('upkeep.restart', '2026-11-11 12:00+01', pg_temp.house('a'), pg_temp.sys('sink_upkeep'), 100);
select pg_temp.post('npc.purchase', '2026-11-12 03:59:59+01', pg_temp.sys('faucet_npc_purchases'), pg_temp.house('b'), 200);
select pg_temp.post('npc.purchase', '2026-11-12 04:00+01', pg_temp.sys('faucet_npc_purchases'), pg_temp.house('b'), 5000);
select pg_temp.post('npc.purchase', '2026-11-10 12:00+01', pg_temp.sys('faucet_npc_purchases'), pg_temp.house('e'), 900);
select pg_temp.post('npc.purchase', '2026-11-10 12:00+01', pg_temp.sys('faucet_npc_purchases'), pg_temp.house('f'), 800);
-- Une dotation et une récompense des Jeux sont hors exploitation : elles ne comptent pas.
select pg_temp.post('house.starting_grant', '2026-11-10 12:00+01', pg_temp.sys('faucet_starting_grant'), pg_temp.house('b'), 7000);
select pg_temp.post('games.reward', '2026-11-10 12:00+01', pg_temp.sys('faucet_games_rewards'), pg_temp.house('b'), 7000);
-- Liturgies : dû et faste accomplis, ou prélevés, dans l'Olympiade.
select pg_temp.post('liturgy.perform', '2026-11-11 12:00+01', pg_temp.house('a'), pg_temp.sys('sink_liturgies'), 40);
select pg_temp.post('liturgy.levy', '2026-11-11 13:00+01', pg_temp.house('a'), pg_temp.sys('sink_liturgies'), 2);
select pg_temp.post('liturgy.perform', '2026-11-12 04:00+01', pg_temp.house('b'), pg_temp.sys('sink_liturgies'), 99);
-- Fêtes : payées par le trésor de Kallistè, deux fois, dont une hors de l'Olympiade ; une grande dépense de travaux ne
-- compte pas.
select pg_temp.post('market.trade', '2026-11-09 12:00+01', pg_temp.house('b'), pg_temp.treasury('c1'), 1000);
select pg_temp.post('city.festival', '2026-11-10 12:00+01', pg_temp.treasury('c1'), pg_temp.sys('sink_festivals'), 120);
select pg_temp.post('city.festival', '2026-11-09 12:00+01', pg_temp.treasury('c1'), pg_temp.sys('sink_festivals'), 30);
select pg_temp.post('city.public_works', '2026-11-10 12:00+01', pg_temp.treasury('c1'), pg_temp.sys('sink_public_works'), 500);
-- Voyages : Alice arrive deux fois dans l'Olympiade (2 h 30 et 1 h 45 en mer : 4 h 15, soit 4 heures), Bob une fois
-- après elle, et un navire d'Alice encore en mer.
alter table game.ships disable trigger ships_guard;
alter table game.voyages disable trigger voyages_guard;
alter table game.voyages disable trigger voyages_settled;
insert into game.ships (id, world_id, house_id, class_id, docked_city_id)
select ('00000000-0000-7000-8000-0000000748' || n || '5')::uuid, '01900000-0000-7000-8000-0000000748f0',
       ('00000000-0000-7000-8000-0000000748' || n || '1')::uuid, 'bireme', null
from unnest(array['a', 'b']) n;
insert into game.voyages (world_id, house_id, ship_id, from_city_id, to_city_id, departed_at, arrives_at, arrived_at)
select '01900000-0000-7000-8000-0000000748f0', ('00000000-0000-7000-8000-0000000748' || n || '1')::uuid,
       ('00000000-0000-7000-8000-0000000748' || n || '5')::uuid, '01900000-0000-7000-8000-0000000748c1',
       '01900000-0000-7000-8000-0000000748c2', departed::timestamptz, departed::timestamptz + sea, arrived::timestamptz
from (values ('a', '2026-11-10 08:00+01', interval '2 hours 30 minutes', '2026-11-10 10:30+01'),
             ('a', '2026-11-11 08:00+01', interval '1 hour 45 minutes', '2026-11-12 03:59+01'),
             ('a', '2026-11-12 08:00+01', interval '5 hours', null),
             ('b', '2026-11-12 01:00+01', interval '3 hours', '2026-11-12 04:00+01')) v (n, departed, sea, arrived);
alter table game.ships enable trigger ships_guard;
alter table game.voyages enable trigger voyages_guard;
alter table game.voyages enable trigger voyages_settled;

select is(pg_temp.scores(),
  'festival_spending:c1:120:0 liturgy_spending:a1:42:0 operating_result:a1:200:0 operating_result:b1:200:1 '
    || 'operating_result:e1:900:3:npc operating_result:f1:800:2:excluded sea_hours:a1:4:0',
  'scores de l''Olympiade : exploitation, liturgies, heures de mer et fêtes, avec ancienneté et drapeaux');
select is((select count(*) from game.games_scores('01900000-0000-7000-8000-0000000748f0', 20769, 20769)
           where event = 'operating_result'), 1::bigint, 'le jour suivant n''a que la vente de Bob');
select is((select count(*) from game.games_scores('01900000-0000-7000-8000-0000000748f9', 20767, 20768)), 0::bigint,
  'un autre monde n''a rien');
select ok(not has_function_privilege('authenticated', 'game.games_scores(uuid, integer, integer)', 'execute')
  and not has_function_privilege('anon', 'game.games_scores(uuid, integer, integer)', 'execute'),
  'un joueur ne lit pas les scores');

-- Palmarès et titres de l'Olympiade 0, que conclut la clôture du jour 116.
insert into game.games_results (id, world_id, olympiad, first_day, last_day, concluded_day, event, rank, house_id, city_id, score, reward)
values ('00000000-0000-7000-8000-000000074801', '01900000-0000-7000-8000-0000000748f0', 0, 4, 115, 116, 'operating_result', 1,
        '00000000-0000-7000-8000-0000000748a1', null, 200, 0),
       ('00000000-0000-7000-8000-000000074802', '01900000-0000-7000-8000-0000000748f0', 0, 4, 115, 116, 'festival_spending', 1,
        null, '01900000-0000-7000-8000-0000000748c1', 120, 0);
insert into game.titles (world_id, result_id, title) values
  ('01900000-0000-7000-8000-0000000748f0', '00000000-0000-7000-8000-000000074801', 'victor'),
  ('01900000-0000-7000-8000-0000000748f0', '00000000-0000-7000-8000-000000074802', 'victor');

create function pg_temp.as_user(id text, statement text) returns setof text language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', id, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
  return query execute statement;
  perform set_config('role', 'none', true);
end $$;

select is((select string_agg(x, ' ' order by x) from pg_temp.as_user('00000000-0000-4000-8000-0000000748ab',
  $$select event || ':' || rank || ':' || coalesce(right(house_id::text, 2), right(city_id::text, 2)) || ':' || reward from public.games_results$$) x),
  'festival_spending:1:c1:0 operating_result:1:a1:0', 'Bob lit le palmarès de son monde');
select is((select string_agg(x, ' ' order by x) from pg_temp.as_user('00000000-0000-4000-8000-0000000748ab',
  $$select title || ':' || event || ':' || olympiad || ':' || coalesce(right(house_id::text, 2), right(city_id::text, 2)) from public.titles$$) x),
  'victor:festival_spending:0:c1 victor:operating_result:0:a1', 'et les titres de chaque maison et de chaque cité');
select is((select count(*) from pg_temp.as_user('00000000-0000-4000-8000-0000000748ad', $$select id::text from public.games_results$$)),
  0::bigint, 'Dion, d''un autre monde, ne lit pas ce palmarès');
select is((select count(*) from pg_temp.as_user('00000000-0000-4000-8000-0000000748ad', $$select id::text from public.titles$$)),
  0::bigint, 'ni ces titres');
select is((select string_agg(x, ' ' order by x) from pg_temp.as_user(u,
    $$select (select count(*) from game.titles)::text || ':' || (select count(*) from game.games_results)::text$$) x),
  n, 'lecture directe des tables, par la règle par ligne : ' || who)
from (values ('00000000-0000-4000-8000-0000000748ab', '2:2', 'Bob lit celles de son monde'),
             ('00000000-0000-4000-8000-0000000748ad', '0:0', 'Dion, d''un autre monde, rien')) v (u, n, who);
select throws_ok($$select * from pg_temp.as_user('00000000-0000-4000-8000-0000000748ab', 'select score::text from game.games_results')$$,
  '42501', null, 'un joueur ne lit pas le score d''un rang');
select throws_ok($$select * from pg_temp.as_user('00000000-0000-4000-8000-0000000748ab', 'select ledger_entry_id::text from game.games_results')$$,
  '42501', null, 'ni son écriture');
select throws_ok($$select * from pg_temp.as_user('00000000-0000-4000-8000-0000000748ab',
  'insert into game.games_results (world_id, olympiad, first_day, last_day, concluded_day, event, rank, house_id, score, reward)
   values (''01900000-0000-7000-8000-0000000748f0'', 186, 1, 2, 3, ''sea_hours'', 1, ''00000000-0000-7000-8000-0000000748b1'', 1, 0)
   returning id::text')$$, '42501', null, 'un joueur n''écrit aucun rang');
select throws_ok($$select * from pg_temp.as_user('00000000-0000-4000-8000-0000000748ab',
  'update game.titles set title = ''bought'' returning id::text')$$, '42501', null, 'ni aucun titre');
select ok(not exists (select 1 from unnest(array['public.games_results', 'public.titles']) v, unnest(array['insert', 'update', 'delete']) p
  where has_table_privilege('authenticated', v, p)), 'ni par les vues publiques');
select throws_ok($$select * from pg_temp.as_user('00000000-0000-4000-8000-0000000748ab',
  'delete from public.games_results returning id::text')$$, '42501', null, 'ni par la vue du palmarès');
select ok(not has_table_privilege('anon', 'public.games_results', 'select') and not has_table_privilege('anon', 'public.titles', 'select'),
  'anon ne lit ni le palmarès ni les titres');
select is((select count(*) from pg_temp.as_user('00000000-0000-4000-8000-0000000748af', $$select id::text from public.titles$$)),
  2::bigint, 'une maison exclue lit encore les titres de son monde (lecture, comme toute vue publique)');

select * from finish();
rollback;
