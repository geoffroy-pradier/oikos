begin;
select plan(38);

-- Négociation des marchands lue par le client (#1233) : `merchant_negotiation_rules` (dialogue ouvert, tours par jour)
-- et `my_merchant_rounds` (tours joués ce jour par maison et par offre). Monde W : Alice et Bob, une escale et deux
-- offres ; monde W2 : Carol, une escale et une offre.

-- Exposition : vues, fonction et droits figés.
select is(
  (select string_agg(relname, ' ' order by relname) from pg_class
   where relnamespace = 'public'::regnamespace and relkind = 'v'
     and relname in ('merchant_negotiation_rules', 'my_merchant_rounds') and reloptions @> array['security_invoker=true']),
  'merchant_negotiation_rules my_merchant_rounds', 'les deux vues lisent au nom du joueur (`security_invoker`)');
select is(
  (select string_agg(c.relname || '>' || pg_get_userbyid(a.grantee) || ':' || a.privilege_type, ' ' order by 1)
   from pg_class c, aclexplode(c.relacl) a
   where c.oid in ('public.merchant_negotiation_rules'::regclass, 'public.my_merchant_rounds'::regclass)
     and a.grantee <> c.relowner),
  'merchant_negotiation_rules>authenticated:SELECT my_merchant_rounds>authenticated:SELECT',
  'un seul droit hors propriétaire : la lecture par les joueurs connectés (liste figée)');
select is(
  (select string_agg(r.rolname || '>' || v, ' ' order by r.rolname, v)
   from pg_roles r, unnest(array['public.merchant_negotiation_rules', 'public.my_merchant_rounds']) v
   where has_table_privilege(r.oid, v, 'select, insert, update, delete, truncate, references, trigger')
     and not r.rolsuper and r.rolname in ('anon', 'authenticated', 'authenticator', 'oikos_service', 'service_role')),
  'authenticated>public.merchant_negotiation_rules authenticated>public.my_merchant_rounds',
  'aucun autre rôle client ou de service n''y a un droit, même hérité');
select is(
  (select string_agg(r.rolname, ' ' order by r.rolname) from pg_roles r
   where has_function_privilege(r.oid, 'game.merchant_negotiation_rules()', 'execute') and not r.rolsuper
     and r.rolname in ('anon', 'authenticated', 'authenticator', 'oikos_service', 'service_role')),
  'authenticated', 'la fonction sous-jacente n''est exécutable que par les joueurs connectés');
select ok(
  (select prosecdef and proconfig = array['search_path=""'] from pg_proc
   where oid = 'game.merchant_negotiation_rules()'::regprocedure),
  'la fonction lit la configuration au nom de son propriétaire, chemin de recherche vide');
select is(
  (select array_agg(column_name::text order by ordinal_position) from information_schema.columns
   where table_schema = 'public' and table_name = 'merchant_negotiation_rules'),
  array['dialogue_open', 'rounds_per_day'],
  'deux colonnes : rien d''autre de la configuration de l''IA (ni modèle, ni prix, ni budget, ni quota)');
select is(
  (select array_agg(column_name::text order by ordinal_position) from information_schema.columns
   where table_schema = 'public' and table_name = 'my_merchant_rounds'),
  array['house_id', 'world_id', 'offer_id', 'game_day', 'rounds'],
  'les tours du jour, sans prix, sans réserve ni réponse du marchand');

-- Aucune version en vigueur (base de test après la graine) : aucune ligne. Sautée si la base en a déjà une.
select case when config.active_version_at(now()) is null
  then is((select count(*) from game.merchant_negotiation_rules()), 0::bigint, 'sans version en vigueur, aucune ligne')
  else skip('une version est déjà en vigueur dans cette base', 1) end;

-- Une version activée maintenant, avec la même horloge : la dernière enregistrée l'emporte (690_clock_reads).
create function pg_temp.activate(p_payload jsonb) returns void language sql as $$
  with v as (insert into config.versions (payload)
             values (jsonb_build_object('clock', jsonb_build_object('tickMinutes', 10, 'dailyCloseHour', 4,
                       'timezone', 'Europe/Paris', 'seasonDays', 7)) || p_payload)
             returning id)
  insert into config.activations (version_id, activate_at) select id, now() from v;
$$;
create function pg_temp.usage(p_enabled jsonb, p_quota jsonb, p_rounds jsonb default '3') returns jsonb
language sql as $$
  select jsonb_build_object(
    'ai', jsonb_strip_nulls(jsonb_build_object(
      'budgetMicroEurosPerActivePlayerMonth', 90000, 'expectedActivePlayers', 4242, 'stewardDailyQuotaPerHouse', 7,
      'merchantDailyQuotaPerHouse', p_quota, 'merchantReplyMaxLength', 180,
      'usages', jsonb_build_object('merchant', jsonb_strip_nulls(jsonb_build_object(
        'enabled', p_enabled, 'model', 'modele-secret', 'timeoutMs', 5000, 'maxOutputTokens', 300,
        'capShareBps', 2500, 'inputMicroEurosPerThousandTokens', 11, 'outputMicroEurosPerThousandTokens', 13))))),
    'merchants', jsonb_build_object('models', '{}'::jsonb,
      'negotiation', jsonb_strip_nulls(jsonb_build_object('roundsPerDay', p_rounds, 'startConcessionBps', 300))));
$$;
create function pg_temp.rules() returns text language sql as $$
  select coalesce(string_agg(format('%s/%s', coalesce(dialogue_open::text, 'nul'), coalesce(rounds_per_day::text, 'nul')), ' '), 'aucune')
  from public.merchant_negotiation_rules;
$$;
grant execute on function pg_temp.rules() to authenticated;

select pg_temp.activate(pg_temp.usage('true', '3'));
set local role anon;
select throws_ok('select * from public.merchant_negotiation_rules', '42501', null, 'un visiteur anonyme ne lit pas les règles');
select throws_ok('select * from public.my_merchant_rounds', '42501', null, 'ni les tours joués');
set local role service_role;
select throws_ok('select * from public.merchant_negotiation_rules', '42501', null,
  'ni `service_role` (le service de jeu lit la configuration directement)');
select throws_ok('select * from public.my_merchant_rounds', '42501', null, 'ni ses tours');
set local role authenticated;
select is(pg_temp.rules(), 'true/3', 'usage ouvert, quota non nul : le dialogue est ouvert, trois tours par jour');
select is((select row_to_json(r)::text from public.merchant_negotiation_rules r), '{"dialogue_open":true,"rounds_per_day":3}',
  'la ligne entière : ni le modèle, ni les prix, ni le budget, ni le quota');
reset role;

-- La vue ne rend que l'interrupteur et le quota : chaque raison de fermer, puis les valeurs mal typées.
select pg_temp.activate(pg_temp.usage('false', '3'));
set local role authenticated;
select is(pg_temp.rules(), 'false/3', 'usage coupé : dialogue fermé, la négociation au formulaire reste');
reset role;
select pg_temp.activate(pg_temp.usage('true', '0'));
set local role authenticated;
select is(pg_temp.rules(), 'false/3', 'quota nul par maison : dialogue fermé (l''API refuserait tout message)');
reset role;
select pg_temp.activate(pg_temp.usage('true', null));
set local role authenticated;
select is(pg_temp.rules(), 'false/3', 'quota absent (version publiée avant le dialogue) : 0, donc fermé');
reset role;
select pg_temp.activate(pg_temp.usage(null, '3'));
set local role authenticated;
select is(pg_temp.rules(), 'false/3', 'interrupteur absent : coupé, comme `DEFAULT_AI`');
reset role;
select pg_temp.activate(pg_temp.usage('"true"', '"3"'));
set local role authenticated;
select is(pg_temp.rules(), 'false/3', 'interrupteur ou quota qui ne sont pas un booléen ou un nombre : fermé, jamais deviné');
reset role;
select pg_temp.activate(pg_temp.usage('true', '1', null));
set local role authenticated;
select is(pg_temp.rules(), 'true/nul', 'sans nombre de tours (pas de section de négociation) : nul');
reset role;
select pg_temp.activate('{}');
set local role authenticated;
select is(pg_temp.rules(), 'false/nul', 'version sans section `ai` ni `merchants` : dialogue fermé, tours nuls');
reset role;
select pg_temp.activate(pg_temp.usage('true', '3', '2.5'));
set local role authenticated;
select throws_ok('select * from public.merchant_negotiation_rules', '22P02', null,
  'un nombre de tours décimal fait échouer la lecture au lieu d''être arrondi');
reset role;
-- Une version activée plus tard ne compte pas encore.
insert into config.versions (id, payload) values ('00000000-0000-7000-8000-00000012330f', pg_temp.usage('false', '3', '9'));
insert into config.activations (version_id, activate_at) values ('00000000-0000-7000-8000-00000012330f', now() + interval '1 hour');
select pg_temp.activate(pg_temp.usage('true', '5', '4'));
set local role authenticated;
select is(pg_temp.rules(), 'true/4', 'la version en vigueur, pas celle qui s''activera dans une heure');
reset role;

-- Tours du jour. Contre-offres posées gardes levées : deux d'Alice aujourd'hui sur E1, une hier, une aujourd'hui sur E2 ;
-- une de Bob aujourd'hui sur E1 ; une de Carol aujourd'hui dans W2.
insert into game.worlds (id, slug, name) values
  ('01900000-0000-7000-8000-0000012331f0', 'tours-du-jour', 'W'),
  ('01900000-0000-7000-8000-0000012331e0', 'tours-du-jour-2', 'W2');
insert into game.cities (id, world_id, slug, name) values
  ('01900000-0000-7000-8000-0000012331f1', '01900000-0000-7000-8000-0000012331f0', 'kalliste', 'Kallistè'),
  ('01900000-0000-7000-8000-0000012331e1', '01900000-0000-7000-8000-0000012331e0', 'kalliste', 'Kallistè');
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000012331aa', 'tours-alice@example.test'),
  ('00000000-0000-4000-8000-0000012331bb', 'tours-bob@example.test'),
  ('00000000-0000-4000-8000-0000012331cc', 'tours-carol@example.test');
insert into game.houses (id, world_id, user_id, name, blazon) values
  ('00000000-0000-7000-8000-0000012331a1', '01900000-0000-7000-8000-0000012331f0', '00000000-0000-4000-8000-0000012331aa', 'Alcméonides', '{}'),
  ('00000000-0000-7000-8000-0000012331b1', '01900000-0000-7000-8000-0000012331f0', '00000000-0000-4000-8000-0000012331bb', 'Philaïdes', '{}'),
  ('00000000-0000-7000-8000-0000012331c1', '01900000-0000-7000-8000-0000012331e0', '00000000-0000-4000-8000-0000012331cc', 'Bacchiades', '{}');
set local session_replication_role = replica;
insert into game.merchant_visits (id, world_id, model, city_id, planned_day, start_day, end_day, starts_at, ends_at, seed) values
  ('00000000-0000-7000-8000-0000012331d1', '01900000-0000-7000-8000-0000012331f0', 'phoenician', '01900000-0000-7000-8000-0000012331f1',
   90, 98, 101, now() - interval '1 day', now() + interval '1 day', repeat('ab', 32)),
  ('00000000-0000-7000-8000-0000012331d2', '01900000-0000-7000-8000-0000012331e0', 'phoenician', '01900000-0000-7000-8000-0000012331e1',
   90, 98, 101, now() - interval '1 day', now() + interval '1 day', repeat('cd', 32));
insert into game.merchant_offers (id, world_id, visit_id, good_id, side, quantity, price_oboles) values
  ('00000000-0000-7000-8000-0000012331e1', '01900000-0000-7000-8000-0000012331f0', '00000000-0000-7000-8000-0000012331d1', 'olive_oil', 'buy', 50, 30),
  ('00000000-0000-7000-8000-0000012331e2', '01900000-0000-7000-8000-0000012331f0', '00000000-0000-7000-8000-0000012331d1', 'wine', 'sell', 50, 40),
  ('00000000-0000-7000-8000-0000012331e3', '01900000-0000-7000-8000-0000012331e0', '00000000-0000-7000-8000-0000012331d2', 'olive_oil', 'buy', 50, 30);
insert into game.merchant_counter_offers (world_id, house_id, offer_id, game_day, round, quantity, price_oboles,
  reserve_oboles, outcome, reply_oboles)
select w, h, o, game.game_day_at(now()) + d, r, 1, 35, 33, 'refused', 31
from (values
  ('01900000-0000-7000-8000-0000012331f0'::uuid, '00000000-0000-7000-8000-0000012331a1'::uuid, '00000000-0000-7000-8000-0000012331e1'::uuid, 0, 1),
  ('01900000-0000-7000-8000-0000012331f0', '00000000-0000-7000-8000-0000012331a1', '00000000-0000-7000-8000-0000012331e1', 0, 2),
  ('01900000-0000-7000-8000-0000012331f0', '00000000-0000-7000-8000-0000012331a1', '00000000-0000-7000-8000-0000012331e1', -1, 1),
  ('01900000-0000-7000-8000-0000012331f0', '00000000-0000-7000-8000-0000012331a1', '00000000-0000-7000-8000-0000012331e2', 0, 1),
  ('01900000-0000-7000-8000-0000012331f0', '00000000-0000-7000-8000-0000012331b1', '00000000-0000-7000-8000-0000012331e1', 0, 1),
  ('01900000-0000-7000-8000-0000012331e0', '00000000-0000-7000-8000-0000012331c1', '00000000-0000-7000-8000-0000012331e3', 0, 1)
) t (w, h, o, d, r);
set local session_replication_role = origin;

-- Alice : ses tours du jour par offre, pas ceux d'hier.
set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-0000012331aa", "role": "authenticated"}';
select results_eq(
  $$select offer_id, rounds from public.my_merchant_rounds order by offer_id$$,
  $$values ('00000000-0000-7000-8000-0000012331e1'::uuid, 2), ('00000000-0000-7000-8000-0000012331e2'::uuid, 1)$$,
  'Alice lit ses tours du jour, offre par offre, sans ceux d''hier');
select is((select count(distinct game_day) from public.my_merchant_rounds), 1::bigint, 'un seul jour : celui de maintenant');
select is(
  (select count(*) from public.my_merchant_rounds where house_id <> '00000000-0000-7000-8000-0000012331a1'), 0::bigint,
  'aucune ligne d''une autre maison, même de son monde');
-- Vues d'agrégat ou de fonction, donc non modifiables (55000) ; et sans droit d'écriture (liste figée ci-dessus).
select throws_ok($$insert into public.my_merchant_rounds values ('00000000-0000-7000-8000-0000012331b1',
    '01900000-0000-7000-8000-0000012331f0', '00000000-0000-7000-8000-0000012331e1', 0, 9)$$, '55000', null,
  'un joueur n''écrit pas par la vue des tours');
select throws_ok($$update public.my_merchant_rounds set rounds = 0$$, '55000', null, 'ni ne remet ses tours à zéro');
select throws_ok($$delete from public.my_merchant_rounds$$, '55000', null, 'ni ne les efface');
select throws_ok($$update public.merchant_negotiation_rules set dialogue_open = true$$, '55000', null,
  'ni n''ouvre le dialogue par la vue des règles');
select throws_ok($$delete from game.merchant_counter_offers$$, '42501', null, 'ni n''efface une contre-offre à la source');
reset role;

-- Bob, du même monde : seulement son tour, jamais ceux d'Alice.
set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-0000012331bb", "role": "authenticated"}';
select results_eq($$select house_id, offer_id, rounds from public.my_merchant_rounds$$,
  $$values ('00000000-0000-7000-8000-0000012331b1'::uuid, '00000000-0000-7000-8000-0000012331e1'::uuid, 1)$$,
  'Bob ne lit que son tour sur l''offre où Alice en a joué deux');
select is((select count(*) from public.my_merchant_rounds where house_id = '00000000-0000-7000-8000-0000012331a1'), 0::bigint,
  'filtrer sur la maison d''Alice ne rend rien');
reset role;

-- Carol, dans un autre monde : son tour seul.
set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-0000012331cc", "role": "authenticated"}';
select results_eq($$select house_id, rounds from public.my_merchant_rounds$$,
  $$values ('00000000-0000-7000-8000-0000012331c1'::uuid, 1)$$, 'Carol ne lit que le sien');
reset role;

-- Un compte sans maison ne lit aucun tour, mais lit les règles.
set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-0000012331dd", "role": "authenticated"}';
select is((select count(*) from public.my_merchant_rounds), 0::bigint, 'un compte sans maison ne lit aucun tour');
select is(pg_temp.rules(), 'true/4', 'les règles sont les mêmes pour tout joueur connecté');
reset role;

-- Sans horloge en vigueur, le jour de jeu est inconnu : aucun tour (l'API refuse alors toute contre-offre).
insert into config.versions (id, payload) values ('00000000-0000-7000-8000-00000012330e', pg_temp.usage('true', '5', '4'));
insert into config.activations (version_id, activate_at) values ('00000000-0000-7000-8000-00000012330e', now());
set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-0000012331aa", "role": "authenticated"}';
select is((select count(*) from public.my_merchant_rounds), 0::bigint, 'sans horloge, aucun tour, jamais un jour inventé');
select is(pg_temp.rules(), 'true/4', 'les règles restent lisibles');
reset role;

select * from finish();
rollback;
