begin;
select plan(36);

-- Jeux de l'Olympiade (#1270) : le classement provisoire est écrit à la clôture (`game.write_games_standing`), dans
-- `game.games_standings`, sans score, et lu sans calcul (`public.my_games_standing`) ; les règles lisibles
-- (`public.games_rules`) ne rendent que les champs prévus.
-- Même horloge que 1253 : l'Olympiade dure T - 7 jours, la présente est l'Olympiade 1, ouverte le jour T - 3, et ses jours
-- déjà écoulés vont de T - 3 à T - 1. Deux mondes : Agora (A, cité Kallistè k) et Brauron (B, cité Délos d).
-- Alice (a) garde une maison dans chacun (A1 et A2), le déclencheur `houses_one_per_account` levé le temps de les fonder.
-- Ventes de la veille : A1 300 et Bob (b) 500 dans A ; A2 700, Chloé (c) 200 et Dion (d) 100 dans B. Kallistè fête pour
-- 100, Délos rien. Un classement qui mêlerait les mondes donnerait cinq concurrents à chaque maison.
create function pg_temp.today() returns integer language sql as $$
  select (((now() at time zone 'Europe/Paris') - interval '4 hours')::date - date '1970-01-01')::integer
$$;
create function pg_temp.at(day integer, t text) returns timestamptz language sql as $$
  select ((date '1970-01-01' + day) + t::time) at time zone 'Europe/Paris'
$$;
create function pg_temp.world(w text) returns uuid language sql as $$
  select ('01900000-0000-7000-8000-0000012700' || w)::uuid
$$;
insert into config.versions (id, payload)
select '00000000-0000-7000-8000-00000012700c',
  jsonb_build_object('clock', '{"dailyCloseHour": 4, "timezone": "Europe/Paris", "seasonDays": 7}'::jsonb,
    'games', jsonb_build_object('olympiadDays', pg_temp.today() - 7, 'futureField', 'secret', 'events', '[
      {"id": "operating_result", "secret": 1, "ranks": [{"rewardOboles": 500, "title": "victor", "secret": 2}]},
      {"id": "festival_spending", "ranks": [{"rewardOboles": 0, "title": null}]}]'::jsonb));
insert into config.activations (version_id, activate_at) values ('00000000-0000-7000-8000-00000012700c', now());
insert into game.worlds (id, slug, name) values
  (pg_temp.world('a0'), 'agora-1270', 'Agora'), (pg_temp.world('b0'), 'brauron-1270', 'Brauron');
insert into game.cities (id, world_id, slug, name) values
  (pg_temp.world('ac'), pg_temp.world('a0'), 'k1270', 'Kallistè'), (pg_temp.world('bc'), pg_temp.world('b0'), 'd1270', 'Délos');
insert into auth.users (id, email)
select ('00000000-0000-4000-8000-0000012700' || n || n)::uuid, 'jeux-1270-' || n || '@example.test'
from unnest(array['a', 'b', 'c', 'd']) n;
alter table game.houses disable trigger houses_one_per_account;
insert into game.houses (id, world_id, user_id, name, blazon, created_at)
select ('00000000-0000-7000-8000-000001270' || h)::uuid, pg_temp.world(w || '0'),
       ('00000000-0000-4000-8000-0000012700' || u || u)::uuid, name, '{}', now() - interval '3 days'
from (values ('0a1', 'a', 'a', 'Alcméonides'), ('0a2', 'b', 'a', 'Alcméonides'), ('00b', 'a', 'b', 'Philaïdes'),
             ('00c', 'b', 'c', 'Chloéides'), ('00d', 'b', 'd', 'Eumolpides')) v (h, w, u, name);
alter table game.houses enable trigger houses_one_per_account;
insert into game.citizenships (house_id, city_id, status)
select id, pg_temp.world(left(right(world_id::text, 2), 1) || 'c'), 'metic'
from game.houses where id::text like '00000000-0000-7000-8000-000001270%';
insert into game.accounts (world_id, kind, house_id)
select world_id, 'house', id from game.houses where id::text like '00000000-0000-7000-8000-000001270%';

create function pg_temp.house(h text) returns uuid language sql as $$
  select id from game.accounts where kind = 'house' and house_id = ('00000000-0000-7000-8000-000001270' || h)::uuid
$$;
create function pg_temp.sys(w text, key text) returns uuid language sql as $$
  select id from game.accounts where world_id = pg_temp.world(w || '0') and system_key = key
$$;
create function pg_temp.post(w text, kind text, at timestamptz, source uuid, payee uuid, amount bigint) returns void
language sql as $$
  with entry as (insert into game.ledger_entries (world_id, kind, created_at) values (pg_temp.world(w || '0'), kind, at)
                 returning id)
  insert into game.ledger_lines (entry_id, account_id, amount)
  select id, payee, amount from entry union all select id, source, -amount from entry
$$;
create function pg_temp.sale(w text, h text, amount bigint) returns void language sql as $$
  select pg_temp.post(w, 'npc.purchase', pg_temp.at(pg_temp.today() - 1, '12:00'), pg_temp.sys(w, 'faucet_npc_purchases'),
                      pg_temp.house(h), amount)
$$;
select pg_temp.sale(w, h, amount)
from (values ('a', '0a1', 300), ('a', '00b', 500), ('b', '0a2', 700), ('b', '00c', 200), ('b', '00d', 100)) v (w, h, amount);
select pg_temp.post('a', 'npc.purchase', pg_temp.at(pg_temp.today() - 5, '12:00'), pg_temp.sys('a', 'faucet_npc_purchases'),
                    (select id from game.accounts where kind = 'treasury' and city_id = pg_temp.world('ac')
                       and not npc_purse and bank_id is null and league_id is null), 1000);
select pg_temp.post('a', 'city.festival', pg_temp.at(pg_temp.today() - 1, '12:00'),
                    (select id from game.accounts where kind = 'treasury' and city_id = pg_temp.world('ac')
                       and not npc_purse and bank_id is null and league_id is null),
                    pg_temp.sys('a', 'sink_festivals'), 100);

create function pg_temp.as_role(r text, n text, statement text) returns setof text language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', '00000000-0000-4000-8000-0000012700' || n || n, 'role', r)::text, true);
  perform set_config('role', r, true);
  return query execute statement;
  perform set_config('role', 'none', true);
end $$;
-- Classement lu par le joueur `n` : maison (deux derniers caractères), épreuve, rang (- : non classé), concurrents, cité.
create function pg_temp.standing(n text) returns text language sql as $$
  select string_agg(x, ' ') from pg_temp.as_role('authenticated', n,
    $q$select right(house_id::text, 2) || '.' || event || ':' || coalesce(rank::text, '-') || '/' || competitors
              || coalesce(':' || right(city_id::text, 2), '')
       from public.my_games_standing order by house_id, event$q$) x
$$;
create function pg_temp.write(w text, days integer, day integer default null) returns integer language sql as $$
  select game.write_games_standing(pg_temp.world(w || '0'), coalesce(day, pg_temp.today()), days)
$$;
create function pg_temp.rows(w text) returns bigint language sql as $$
  select count(*) from game.games_standings where world_id = pg_temp.world(w || '0')
$$;
-- Classement écrit d'un monde : cité ou maison (deux derniers caractères), épreuve, rang, concurrents, premier jour.
create function pg_temp.written(w text) returns text language sql as $$
  select string_agg(right(coalesce(house_id, city_id)::text, 2) || '.' || event || ':' || rank || '/' || competitors
                    || '@' || (first_day - pg_temp.today()), ' ' order by event, rank)
  from game.games_standings where world_id = pg_temp.world(w || '0')
$$;

-- La clôture du jour présent écrit le classement de chaque monde : deux rangs dans A plus Kallistè, trois dans B.
select is((select array_agg(pg_temp.write(w, pg_temp.today() - 7) order by w) from unnest(array['a', 'b']) w),
  array[3, 3], 'la clôture écrit le classement de chaque monde et rend le nombre de lignes écrites');
select is(pg_temp.written('a'), 'ac.festival_spending:1/1@-3 0b.operating_result:1/2@-3 a1.operating_result:2/2@-3',
  'A : Bob devant A1, Kallistè seule à fêter ; l''Olympiade ouverte trois jours plus tôt');
select is(pg_temp.written('b'), 'a2.operating_result:1/3@-3 0c.operating_result:2/3@-3 0d.operating_result:3/3@-3',
  'B : A2, maison d''Alice dans ce monde, devant Chloé et Dion ; aucune fête, aucune ligne');

-- Règles : seuls les champs prévus, ni champ ajouté à une épreuve ou à un rang, ni autre champ de la section.
select is((select string_agg(x, ' ') from pg_temp.as_role('authenticated', 'b', $$select events::text from public.games_rules$$) x),
  '[{"id": "operating_result", "ranks": [{"title": "victor", "rewardOboles": 500}]}, '
    || '{"id": "festival_spending", "ranks": [{"title": null, "rewardOboles": 0}]}]',
  'les règles ne rendent que l''identifiant et les rangs (récompense, titre) de chaque épreuve, dans l''ordre');
select is((select string_agg(attname, ' ' order by attnum) from pg_attribute
           where attrelid = 'public.games_rules'::regclass and attnum > 0 and not attisdropped),
  'olympiad_days events', 'aucun autre champ de la section games');

-- Deux mondes : chaque maison d'Alice est classée dans le sien seul.
select is(pg_temp.standing('a'),
  'a1.festival_spending:1/1:ac a1.operating_result:2/2 a2.festival_spending:-/0:bc a2.operating_result:1/3',
  'Alice : A1 deuxième sur deux dans A, Kallistè première ; A2 première sur trois dans B, Délos sans fête');
select is(pg_temp.standing('b'), '0b.festival_spending:1/1:ac 0b.operating_result:1/2',
  'Bob ne lit que sa maison : premier sur deux dans A, sans les maisons de B');
select is(pg_temp.standing('c'), '0c.festival_spending:-/0:bc 0c.operating_result:2/3',
  'Chloé, dans B, deuxième sur trois, derrière la maison d''Alice de ce monde');
select is((select count(*) from pg_temp.as_role('authenticated', 'b', $$select house_id::text from game.my_games_standing()
                                                                        where house_id::text like '%0a_'$$)),
  0::bigint, 'Bob ne lit aucune ligne d''Alice, même par la fonction');

-- Ni lecture ni écriture de la table par un client ; ni exécution de l'écriture.
select throws_ok($$select * from pg_temp.as_role('authenticated', 'b', 'select rank::text from game.games_standings')$$,
  '42501', null, 'un joueur ne lit pas la table du classement');
select throws_ok($$select * from pg_temp.as_role('authenticated', 'b',
  'update game.games_standings set rank = 1 returning rank::text')$$, '42501', null, 'ni ne la modifie');
select throws_ok($$select * from pg_temp.as_role('authenticated', 'b',
  'delete from game.games_standings returning rank::text')$$, '42501', null, 'ni n''y supprime');
select throws_ok($$select * from pg_temp.as_role('authenticated', 'b', format(
  'insert into game.games_standings (world_id, day, olympiad, first_day, last_day, event, house_id, rank, competitors)
   values (%L, %s, 1, %s, %s, ''operating_result'', ''00000000-0000-7000-8000-00000127000b'', 1, 1) returning rank::text',
  pg_temp.world('a0'), pg_temp.today(), pg_temp.today() - 3, 2 * pg_temp.today() - 11))$$,
  '42501', null, 'ni n''y écrit son rang');
select throws_ok($$select * from pg_temp.as_role('authenticated', 'b', format(
  'select game.write_games_standing(%L, %s, 1)::text', pg_temp.world('a0'), pg_temp.today()))$$,
  '42501', null, 'ni ne fait écrire le classement');
select ok(not has_table_privilege('anon', 'game.games_standings', 'select')
          and not has_function_privilege('anon', 'game.write_games_standing(uuid, integer, integer)', 'execute')
          and not has_function_privilege('authenticated', 'game.write_games_standing(uuid, integer, integer)', 'execute'),
  'ni anon ni un joueur n''ont la table ou l''écriture');
select ok((select relrowsecurity from pg_class where oid = 'game.games_standings'::regclass)
          and (select string_agg(policyname || ':' || array_to_string(roles, ','), ' ') from pg_policies
               where schemaname = 'game' and tablename = 'games_standings') = 'service_all:oikos_service',
  'règles par ligne actives, pour le seul service');
select throws_ok($$select * from pg_temp.as_role('oikos_service', 'b', 'delete from game.games_standings returning rank::text')$$,
  '42501', null, 'le service ne touche pas la table à la main');

-- Une vente d'hier, comptée après la clôture, n'entre dans le classement qu'à la clôture suivante.
select pg_temp.sale('a', '0a1', 1000);
select is(pg_temp.standing('a'),
  'a1.festival_spending:1/1:ac a1.operating_result:2/2 a2.festival_spending:-/0:bc a2.operating_result:1/3',
  'la lecture ne calcule pas : la vente ne change pas le classement lu');
select ok((select prosrc not like '%games_scores%' and prosrc like '%games_standings%' from pg_proc
           where oid = 'game.my_games_standing()'::regprocedure), 'la lecture ne relit aucun score, seulement le classement écrit');
select is((select x from pg_temp.as_role('oikos_service', 'b', format(
    'select game.write_games_standing(%L, %s, %s)::text', pg_temp.world('a0'), pg_temp.today(), pg_temp.today() - 7)) x),
  '3', 'le service, à la clôture, réécrit le classement');
select is(pg_temp.written('a'), 'ac.festival_spending:1/1@-3 a1.operating_result:1/2@-3 0b.operating_result:2/2@-3',
  'A1 passe devant Bob');
select is(pg_temp.standing('a'),
  'a1.festival_spending:1/1:ac a1.operating_result:1/2 a2.festival_spending:-/0:bc a2.operating_result:1/3',
  'et Alice lit A1 première dans A, sans rien changer dans B');
select is(pg_temp.write('a', pg_temp.today() - 7), 3, 'réécrit le même jour, il remplace le classement du monde');
select is(pg_temp.rows('a'), 3::bigint, 'sans le doubler');

-- Un classement ne recule pas, ni avant une clôture enregistrée, ni avant un classement plus récent.
select throws_ok($$select pg_temp.write('a', pg_temp.today() - 7, pg_temp.today() - 1)$$, '23001', null,
  'un classement d''un jour plus ancien que celui écrit est refusé');
select throws_ok($$select pg_temp.write('a', 0)$$, '22023', null, 'une Olympiade sans durée est refusée');
select throws_ok($$select game.write_games_standing(null, pg_temp.today(), 1)$$, '22023', null, 'un monde absent aussi');

-- Une Olympiade d'une autre durée a d'autres jours : B, classé pour une durée d'un jour de plus, ouvre la veille.
select is(pg_temp.write('b', pg_temp.today() - 8), 3, 'B classé pour une Olympiade d''une autre durée');
select is(pg_temp.written('b'), 'a2.operating_result:1/3@-4 0c.operating_result:2/3@-4 0d.operating_result:3/3@-4',
  'sur ses propres jours');
select is(pg_temp.standing('a'),
  'a1.festival_spending:1/1:ac a1.operating_result:1/2 a2.festival_spending:-/0:bc a2.operating_result:-/0',
  'un classement d''autres jours que l''Olympiade en cours n''est pas lu pour A2 ; A1 garde le sien');
-- Le premier jour d'une Olympiade, la clôture efface le classement du monde, et seulement le sien.
select is(pg_temp.write('b', pg_temp.today() - 4), 0, 'le premier jour de l''Olympiade, rien n''est écrit');
select is(pg_temp.rows('b'), 0::bigint, 'et le classement précédent du monde est effacé');
select is(pg_temp.rows('a'), 3::bigint, 'celui de l''autre monde reste');
insert into game.daily_closes (world_id, game_day, close_at, config_version_id)
values (pg_temp.world('b0'), pg_temp.today(), now() - interval '1 minute', '00000000-0000-7000-8000-00000012700c');
select throws_ok($$select pg_temp.write('b', pg_temp.today() - 7, pg_temp.today() - 1)$$, '23001', null,
  'un classement d''un jour antérieur à la dernière clôture enregistrée est refusé');
select is(pg_temp.write('b', pg_temp.today() - 7), 3, 'celui du jour de cette clôture passe');
select is(pg_temp.standing('c'), '0c.festival_spending:-/0:bc 0c.operating_result:2/3', 'et Chloé relit son rang');

select * from finish();
rollback;
