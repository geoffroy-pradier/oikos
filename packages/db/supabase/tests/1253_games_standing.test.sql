begin;
select plan(25);

-- Jeux de l'Olympiade (#1253) : règles lisibles et classement provisoire de sa maison, sans score. Le jour de jeu présent
-- (T) est celui de l'horloge du test (clôture à 4 h, heure de Paris). Pour que le test ne dépende pas du jour où il
-- tourne, l'Olympiade dure T - 7 jours : la présente est l'Olympiade 1, ouverte le jour T - 3 (F), et ses jours déjà
-- écoulés vont de F à T - 1. La base ne valide pas la configuration : cette durée n'existe que pour le test.
-- Un monde à lui (deux cités, Kallistè k et Halos h). Résultat d'exploitation sur les jours écoulés : Alice (a) 500,
-- Bob (b) 500, plus jeune, Héra (7) et Iole (8) 400, créées au même instant, Chloé (c) 300 et 5 000 aujourd'hui, Nikias
-- (6) -100, Xénon (9) rien (900 la veille de F), Phédon (f), exclu, 2 000, Eudore (e), maison PNJ, 3 000. Dion (d) joue
-- dans un autre monde ; Zoé (0) n'a pas de maison.
create function pg_temp.today() returns integer language sql as $$
  select (((now() at time zone 'Europe/Paris') - interval '4 hours')::date - date '1970-01-01')::integer
$$;
-- Un instant du jour de jeu `day` (jour civil local), à l'heure locale `t`.
create function pg_temp.at(day integer, t text) returns timestamptz language sql as $$
  select ((date '1970-01-01' + day) + t::time) at time zone 'Europe/Paris'
$$;
insert into config.versions (id, payload)
select '00000000-0000-7000-8000-00000000c160',
  jsonb_build_object('clock', '{"dailyCloseHour": 4, "timezone": "Europe/Paris", "seasonDays": 7}'::jsonb,
    'games', jsonb_build_object('olympiadDays', pg_temp.today() - 7, 'events', '[
      {"id": "operating_result", "ranks": [{"rewardOboles": 500, "title": "victor"}, {"rewardOboles": 0, "title": "laureate"},
                                           {"rewardOboles": 0, "title": "laureate"}]},
      {"id": "liturgy_spending", "ranks": [{"rewardOboles": 0, "title": "victor"}]},
      {"id": "festival_spending", "ranks": [{"rewardOboles": 0, "title": "victor"}]}]'::jsonb));
insert into config.activations (version_id, activate_at) values ('00000000-0000-7000-8000-00000000c160', now());
insert into game.worlds (id, slug, name) values
  ('01900000-0000-7000-8000-0000001600f0', 'jeux-1253', 'Jeux'), ('01900000-0000-7000-8000-0000001600f9', 'ailleurs-1253', 'Ailleurs');
insert into game.cities (id, world_id, slug, name, created_at) values
  ('01900000-0000-7000-8000-0000001600c1', '01900000-0000-7000-8000-0000001600f0', 'k1253', 'Kallistè', now() - interval '1 day'),
  ('01900000-0000-7000-8000-0000001600c2', '01900000-0000-7000-8000-0000001600f0', 'h1253', 'Halos', now()),
  ('01900000-0000-7000-8000-0000001600c9', '01900000-0000-7000-8000-0000001600f9', 'd1253', 'Delphis', now());
insert into auth.users (id, email)
select ('00000000-0000-4000-8000-0000001600' || n || n)::uuid, 'jeux-1253-' || n || '@example.test'
from unnest(array['a', 'b', 'c', 'd', 'f', '6', '7', '8', '9', '0', '1', '2']) n;
insert into game.houses (id, world_id, user_id, name, blazon, kind, created_at)
select ('00000000-0000-7000-8000-00000016001' || n)::uuid, ('01900000-0000-7000-8000-0000001600' || w)::uuid,
       case when kind = 'npc' then null else ('00000000-0000-4000-8000-0000001600' || n || n)::uuid end, name, '{}',
       kind, now() - age * interval '1 day'
from (values ('a', 'f0', 'player', 9, 'Alcméonides'), ('b', 'f0', 'player', 8, 'Philaïdes'), ('7', 'f0', 'player', 6, 'Héréides'),
             ('8', 'f0', 'player', 6, 'Iolides'), ('c', 'f0', 'player', 5, 'Chloéides'), ('6', 'f0', 'player', 4, 'Nikiades'),
             ('9', 'f0', 'player', 3, 'Xénonides'), ('f', 'f0', 'player', 2, 'Phédonides'), ('e', 'f0', 'npc', 1, 'Eudorides'),
             ('d', 'f9', 'player', 1, 'Eumolpides')) h (n, w, kind, age, name);
insert into game.citizenships (house_id, city_id, status)
select ('00000000-0000-7000-8000-00000016001' || n)::uuid, ('01900000-0000-7000-8000-0000001600' || c)::uuid, s
from (values ('a', 'c1', 'metic'), ('b', 'c2', 'metic'), ('7', 'c1', 'metic'), ('8', 'c1', 'metic'), ('c', 'c1', 'metic'),
             ('6', 'c1', 'metic'), ('9', 'c1', 'metic'), ('f', 'c1', 'metic'), ('d', 'c9', 'metic')) h (n, c, s);
insert into game.accounts (id, world_id, kind, house_id)
select ('00000000-0000-7000-8000-00000016002' || n)::uuid, world_id, 'house', id
from game.houses h cross join lateral (select right(h.id::text, 1) as n) x
where h.id::text like '00000000-0000-7000-8000-00000016001_';
insert into admin.sanctions (user_id, kind, reason, author_id, validated_by) values
  ('00000000-0000-4000-8000-0000001600ff', 'ban', 'Fraude', '00000000-0000-4000-8000-000000160011',
   '00000000-0000-4000-8000-000000160022');

create function pg_temp.sys(world text, key text) returns uuid language sql as $$
  select id from game.accounts where world_id = ('01900000-0000-7000-8000-0000001600' || world)::uuid and system_key = key
$$;
create function pg_temp.house(n text) returns uuid language sql as $$ select ('00000000-0000-7000-8000-00000016002' || n)::uuid $$;
create function pg_temp.treasury(city text) returns uuid language sql as $$
  select id from game.accounts where kind = 'treasury' and not npc_purse and bank_id is null and league_id is null
    and city_id = ('01900000-0000-7000-8000-0000001600' || city)::uuid
$$;
-- Une écriture datée de deux lignes : `amount` oboles de `source` à `payee`. Les contrôles différés ne jouent pas : le
-- test ne valide rien.
create function pg_temp.post(world text, kind text, at timestamptz, source uuid, payee uuid, amount bigint) returns void
language sql as $$
  with entry as (insert into game.ledger_entries (world_id, kind, created_at)
                 values (('01900000-0000-7000-8000-0000001600' || world)::uuid, kind, at) returning id)
  insert into game.ledger_lines (entry_id, account_id, amount)
  select id, payee, amount from entry union all select id, source, -amount from entry
$$;
-- Une vente à un PNJ, au résultat d'exploitation de la maison `n`.
create function pg_temp.sale(n text, at timestamptz, amount bigint) returns void language sql as $$
  select pg_temp.post(case when n = 'd' then 'f9' else 'f0' end, 'npc.purchase', at,
                      pg_temp.sys(case when n = 'd' then 'f9' else 'f0' end, 'faucet_npc_purchases'), pg_temp.house(n), amount)
$$;
select pg_temp.sale('a', pg_temp.at(pg_temp.today() - 1, '12:00'), 500);
select pg_temp.sale('b', pg_temp.at(pg_temp.today() - 3, '04:00'), 300);
select pg_temp.sale('b', pg_temp.at(pg_temp.today() - 2, '12:00'), 200);
select pg_temp.sale(n, pg_temp.at(pg_temp.today() - 1, '12:00'), 400) from unnest(array['7', '8']) n;
select pg_temp.sale('c', pg_temp.at(pg_temp.today() - 1, '12:00'), 300);
select pg_temp.sale('c', pg_temp.at(pg_temp.today(), '04:00'), 5000);
select pg_temp.post('f0', 'house.starting_grant', pg_temp.at(pg_temp.today() - 4, '12:00'), pg_temp.sys('f0', 'faucet_starting_grant'),
                    pg_temp.house('6'), 1000);
select pg_temp.post('f0', 'upkeep.restart', pg_temp.at(pg_temp.today() - 1, '12:00'), pg_temp.house('6'), pg_temp.sys('f0', 'sink_upkeep'),
                    100);
select pg_temp.sale('9', pg_temp.at(pg_temp.today() - 3, '03:59:59'), 900);
select pg_temp.sale('f', pg_temp.at(pg_temp.today() - 1, '12:00'), 2000);
select pg_temp.sale('e', pg_temp.at(pg_temp.today() - 1, '12:00'), 3000);
select pg_temp.sale('d', pg_temp.at(pg_temp.today() - 1, '12:00'), 100);
-- Fêtes : Kallistè 120, Halos 50 et 1 000 aujourd'hui, sur des trésors garnis avant l'Olympiade par Eudore.
select pg_temp.post('f0', 'market.trade', pg_temp.at(pg_temp.today() - 5, '12:00'), pg_temp.house('e'), pg_temp.treasury(c), 1500)
from unnest(array['c1', 'c2']) c;
select pg_temp.post('f0', 'city.festival', pg_temp.at(pg_temp.today() - 1, '12:00'), pg_temp.treasury('c1'),
                    pg_temp.sys('f0', 'sink_festivals'), 120);
select pg_temp.post('f0', 'city.festival', pg_temp.at(pg_temp.today() - 2, '12:00'), pg_temp.treasury('c2'),
                    pg_temp.sys('f0', 'sink_festivals'), 50);
select pg_temp.post('f0', 'city.festival', pg_temp.at(pg_temp.today(), '05:00'), pg_temp.treasury('c2'),
                    pg_temp.sys('f0', 'sink_festivals'), 1000);
-- Depuis #1270, la clôture du jour présent écrit le classement provisoire de chaque monde, que la vue lit.
select game.write_games_standing(('01900000-0000-7000-8000-0000001600' || w)::uuid, pg_temp.today(), pg_temp.today() - 7)
from unnest(array['f0', 'f9']) w;

create function pg_temp.as_user(n text, statement text) returns setof text language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', '00000000-0000-4000-8000-0000001600' || n || n, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
  return query execute statement;
  perform set_config('role', 'none', true);
end $$;
-- Classement lu par le joueur `n` dans la vue : épreuve, rang (- : non classé), concurrents, cité éventuelle.
create function pg_temp.standing(n text) returns text language sql as $$
  select string_agg(x, ' ') from pg_temp.as_user(n,
    $q$select event || ':' || coalesce(rank::text, '-') || '/' || competitors || coalesce(':' || right(city_id::text, 2), '')
       from public.my_games_standing order by house_id, event$q$) x
$$;

-- Règles des Jeux : lisibles par tout joueur connecté, en lecture seule, jamais par un visiteur anonyme.
select is((select string_agg(x, ' ') from pg_temp.as_user('0',
    $$select (olympiad_days = (((now() at time zone 'Europe/Paris') - interval '4 hours')::date - date '1970-01-01') - 7)::text
             || ':' || string_agg(e ->> 'id' || '/' || jsonb_array_length(e -> 'ranks'), ',' order by i)
      from public.games_rules cross join jsonb_array_elements(events) with ordinality x (e, i) group by olympiad_days$$) x),
  'true:operating_result/3,liturgy_spending/1,festival_spending/1',
  'un compte, même sans maison, lit la durée de l''Olympiade et les épreuves ouvertes, dans l''ordre');
select is((select string_agg(x, ' ') from pg_temp.as_user('0',
    $$select events -> 0 -> 'ranks' -> 0 ->> 'title' || ':' || (events -> 0 -> 'ranks' -> 0 ->> 'rewardOboles') from public.games_rules$$) x),
  'victor:500', 'avec le titre et la récompense de chaque rang, publics comme le palmarès');
select ok(not exists (select 1 from unnest(array['public.games_rules', 'public.my_games_standing']) v,
                                    unnest(array['insert', 'update', 'delete', 'truncate']) p
                      where has_table_privilege('authenticated', v, p)), 'les deux vues sont en lecture seule');
select throws_ok($$select * from pg_temp.as_user('a', 'delete from public.games_rules returning olympiad_days::text')$$,
  null, null, 'un joueur ne change pas les règles par la vue');
select ok(not has_table_privilege('anon', 'public.games_rules', 'select')
          and not has_function_privilege('anon', 'game.games_rules()', 'execute'), 'anon ne lit pas les règles des Jeux');

-- Classement provisoire : celui de `rankGamesEvent` sur les jours écoulés. Alice et Bob à 500, Alice plus ancienne ;
-- Héra et Iole à 400, même ancienneté de création, la plus petite identifiante d'abord ; Chloé, 300 hier, 5 000
-- aujourd'hui, qui ne compte pas encore. Cinq concurrents : ni la maison PNJ, ni l'exclu, ni Nikias, ni Xénon.
select is(pg_temp.standing('a'), 'festival_spending:1/2:c1 liturgy_spending:-/0 operating_result:1/5',
  'Alice : première ex aequo par l''ancienneté, sa cité première des fêtes, aucune liturgie');
select is(pg_temp.standing('b'), 'festival_spending:2/2:c2 liturgy_spending:-/0 operating_result:2/5',
  'Bob : second à égalité de score, premier jour de l''Olympiade compté, sa cité d''Halos seconde (fête d''aujourd''hui exclue)');
select is(
  (select string_agg(n || '=' || (select x from pg_temp.as_user(n,
     $q$select rank::text || '/' || competitors from public.my_games_standing where event = 'operating_result'$q$) x), ' ')
   from unnest(array['7', '8', 'c']) n),
  '7=3/5 8=4/5 c=5/5', 'à égalité d''ancienneté, le plus petit identifiant ; la vente d''aujourd''hui ne compte pas');
select is(
  (select string_agg(n || '=' || (select x from pg_temp.as_user(n,
     $q$select coalesce(rank::text, '-') || '/' || competitors from public.my_games_standing where event = 'operating_result'$q$) x),
     ' ')
   from unnest(array['6', '9', 'f']) n),
  '6=-/5 9=-/5 f=-/5',
  'non classés : un résultat négatif, une vente de l''Olympiade précédente, un compte exclu ; ils voient le nombre de concurrents');
select is((select string_agg(x, ' ') from pg_temp.as_user('a',
    $$select distinct olympiad || ':' || (first_day = (((now() at time zone 'Europe/Paris') - interval '4 hours')::date - date '1970-01-01') - 3)
             || ':' || (last_day - first_day + 1 = olympiad_days) from public.my_games_standing, public.games_rules$$) x),
  '1:true:true', 'l''Olympiade en cours, ses premier et dernier jours');

-- Aucun score : ni colonne, ni fonction des scores, ni lecture d'une autre maison.
select is((select string_agg(attname, ' ' order by attnum) from pg_attribute
           where attrelid = 'public.my_games_standing'::regclass and attnum > 0 and not attisdropped),
  'house_id world_id olympiad first_day last_day event city_id rank competitors', 'colonnes du classement : liste figée, sans score');
select is((select string_agg(attname, ' ' order by attnum) from pg_attribute
           where attrelid = 'public.games_rules'::regclass and attnum > 0 and not attisdropped),
  'olympiad_days events', 'colonnes des règles : liste figée');
select is((select pg_get_function_result('game.my_games_standing()'::regprocedure)),
  'TABLE(house_id uuid, world_id uuid, olympiad integer, first_day integer, last_day integer, event text, city_id uuid, rank integer, competitors integer)',
  'la fonction ne rend aucun score');
select is((select pronargs::integer from pg_proc where oid = 'game.my_games_standing()'::regprocedure), 0,
  'elle ne prend aucun paramètre : on ne choisit pas la maison lue');
select throws_ok($$select * from pg_temp.as_user('a',
  'select score::text from game.games_scores(''01900000-0000-7000-8000-0000001600f0'', 0, 100000)')$$,
  '42501', null, 'un joueur n''exécute pas la fonction des scores');
select is((select string_agg(x, ' ') from pg_temp.as_user('a', $$select distinct house_id::text from public.my_games_standing$$) x),
  '00000000-0000-7000-8000-00000016001a', 'Alice ne lit que sa maison par la vue');
select is((select string_agg(x, ' ') from pg_temp.as_user('a', $$select distinct house_id::text from game.my_games_standing()$$) x),
  '00000000-0000-7000-8000-00000016001a', 'et par la fonction');
select is(pg_temp.standing('d'), 'festival_spending:-/0:c9 liturgy_spending:-/0 operating_result:1/1',
  'Dion est classé dans son seul monde, sans les maisons d''Alice');
select is((select count(*) from pg_temp.as_user('0', $$select house_id::text from public.my_games_standing$$)), 0::bigint,
  'un compte sans maison ne lit rien');
select is((select count(*) from pg_temp.as_user('0', $$select house_id::text from game.my_games_standing()$$)), 0::bigint,
  'ni par la fonction');
select ok(not has_table_privilege('anon', 'public.my_games_standing', 'select')
          and not has_function_privilege('anon', 'game.my_games_standing()', 'execute'), 'anon ne lit aucun classement');
select ok(not has_function_privilege('oikos_service', 'game.my_games_standing()', 'execute')
          and not has_function_privilege('oikos_service', 'game.games_rules()', 'execute'), 'le service n''en a pas l''usage');

-- Le premier jour d'une Olympiade, aucun jour n'est écoulé : rien n'est classé. Une épreuve fermée n'a pas de ligne.
insert into config.versions (id, payload)
select '00000000-0000-7000-8000-00000000c161',
  jsonb_build_object('clock', '{"dailyCloseHour": 4, "timezone": "Europe/Paris", "seasonDays": 7}'::jsonb,
    'games', jsonb_build_object('olympiadDays', pg_temp.today() - 4,
                                'events', '[{"id": "operating_result", "ranks": [{"rewardOboles": 0, "title": null}]}]'::jsonb));
insert into config.activations (version_id, activate_at) values ('00000000-0000-7000-8000-00000000c161', now());
select is(pg_temp.standing('a'), 'operating_result:-/0', 'premier jour de l''Olympiade : aucun concurrent, aucune épreuve fermée');
-- Sans section `games` : ni règles, ni classement.
insert into config.versions (id, payload) values ('00000000-0000-7000-8000-00000000c162',
  '{"clock": {"dailyCloseHour": 4, "timezone": "Europe/Paris", "seasonDays": 7}}');
insert into config.activations (version_id, activate_at) values ('00000000-0000-7000-8000-00000000c162', now());
select is((select count(*) from pg_temp.as_user('a', $$select olympiad_days::text from public.games_rules$$)), 0::bigint,
  'sans Jeux dans la configuration, aucune règle');
select is((select count(*) from pg_temp.as_user('a', $$select event from public.my_games_standing$$)), 0::bigint,
  'ni aucun classement');

select * from finish();
rollback;
