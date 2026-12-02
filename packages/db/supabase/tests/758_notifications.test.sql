begin;
select plan(57);

-- Notifications (#758) : Alice (a, deux appareils, ordres coupés), Bob (b, un appareil), Carole (c, rien) et Daphné
-- (d, super-administratrice, un appareil).
insert into auth.users (id, email)
select ('00000000-0000-4000-8000-0000000758a' || n)::uuid, 'push-' || n || '@example.test' from unnest(array['a', 'b', 'c', 'd']) n;
insert into admin.roles (user_id, role, granted_by) values ('00000000-0000-4000-8000-0000000758ad', 'super_admin', null);
create function pg_temp.keys(n int) returns text[] language sql as $$
  select array['B' || repeat('A', 84) || chr(65 + n) || 'A', repeat('A', 20) || chr(65 + n) || 'Q']
$$;
insert into game.push_subscriptions (id, user_id, endpoint, p256dh, auth, device)
select ('00000000-0000-7000-8000-0000000758' || s)::uuid, ('00000000-0000-4000-8000-0000000758a' || u)::uuid,
       'https://fcm.googleapis.com/fcm/send/' || s, (pg_temp.keys(n))[1], (pg_temp.keys(n))[2], d
from (values ('a1', 'a', 1, 'Firefox · Linux'), ('a2', 'a', 2, 'Safari · iOS'), ('b1', 'b', 3, 'Chrome · Android'),
             ('d1', 'd', 4, 'Edge · Windows')) v (s, u, n, d);
insert into game.notification_preferences (user_id, type, enabled) values
  ('00000000-0000-4000-8000-0000000758aa', 'order_executed', false),
  ('00000000-0000-4000-8000-0000000758aa', 'omen', true),
  ('00000000-0000-4000-8000-0000000758ab', 'ship_arrived', false);

create function pg_temp.as_user(id text, statement text) returns setof text language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', id, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
  return query execute statement;
  perform set_config('role', 'none', true);
end $$;
create function pg_temp.as_anon(statement text) returns setof text language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
  perform set_config('role', 'anon', true);
  return query execute statement;
  perform set_config('role', 'none', true);
end $$;
create function pg_temp.as_service(statement text) returns setof text language plpgsql as $$
begin
  perform set_config('role', 'oikos_service', true);
  return query execute statement;
  perform set_config('role', 'none', true);
end $$;
create function pg_temp.devices() returns text language sql as $$
  select string_agg(right(user_id::text, 1) || left(device, 1), ' ' order by user_id, device) from game.push_subscriptions
  where user_id::text like '00000000-0000-4000-8000-0000000758a_'
$$;
create function pg_temp.prefs() returns text language sql as $$
  select string_agg(right(user_id::text, 1) || ':' || type || '=' || enabled, ' ' order by user_id, type)
  from game.notification_preferences where user_id::text like '00000000-0000-4000-8000-0000000758a_'
$$;

-- Lecture : chaque compte lit ses appareils et ses préférences, et rien d'autre.
select ok((select bool_and(relrowsecurity) from pg_class where oid in ('game.push_subscriptions'::regclass, 'game.notification_preferences'::regclass)),
  'règles par ligne actives sur les deux tables');
select is((select string_agg(tablename || '.' || policyname || ':' || cmd || ':' || array_to_string(roles, ','), ' ' order by tablename, policyname)
           from pg_policies where schemaname = 'game' and tablename in ('push_subscriptions', 'notification_preferences')),
  'notification_preferences.notification_preferences_read_own:SELECT:authenticated notification_preferences.service_all:ALL:oikos_service '
    || 'push_subscriptions.push_subscriptions_read_own:SELECT:authenticated push_subscriptions.service_all:ALL:oikos_service',
  'quatre règles : la lecture du compte et le service, sur chaque table');
select is((select string_agg(x, ' ') from pg_temp.as_user('00000000-0000-4000-8000-0000000758aa',
  'select device from public.my_push_subscriptions order by id') x), 'Firefox · Linux Safari · iOS', 'Alice lit ses deux appareils');
select is((select string_agg(x, ' ') from pg_temp.as_user('00000000-0000-4000-8000-0000000758ab',
  'select right(id::text, 2) from public.my_push_subscriptions') x), 'b1', 'Bob ne lit que le sien');
select is((select string_agg(x, ' ') from pg_temp.as_user('00000000-0000-4000-8000-0000000758ad',
  'select right(id::text, 2) from game.push_subscriptions') x), 'd1', 'une super-administratrice ne lit que le sien, même dans la table');
select is((select count(*) from pg_temp.as_user('00000000-0000-4000-8000-0000000758ab',
  $$select device from game.push_subscriptions where user_id = '00000000-0000-4000-8000-0000000758aa'$$)),
  0::bigint, 'même en le nommant, Bob ne lit pas un appareil d''Alice');
select is((select count(*) from pg_temp.as_user('00000000-0000-4000-8000-0000000758ac', 'select device from public.my_push_subscriptions')),
  0::bigint, 'Carole, sans abonnement, ne lit rien');
select is((select string_agg(x, ' ') from pg_temp.as_user('00000000-0000-4000-8000-0000000758aa',
  'select type || ''='' || enabled from public.my_notification_preferences order by type') x),
  'omen=true order_executed=false', 'Alice lit ses préférences');
select is((select string_agg(x, ' ') from pg_temp.as_user('00000000-0000-4000-8000-0000000758ab',
  'select type || ''='' || enabled from game.notification_preferences') x), 'ship_arrived=false', 'Bob ne lit que les siennes');
select is((select count(*) from pg_temp.as_user('00000000-0000-4000-8000-0000000758ad', 'select type from game.notification_preferences')),
  0::bigint, 'ni une super-administratrice celles d''un autre');

-- Le point d'envoi et les clés ne sortent jamais vers un client, pas même vers le compte lui-même.
select is((select string_agg(attname, ' ' order by attnum) from pg_attribute where attrelid = 'public.my_push_subscriptions'::regclass and attnum > 0),
  'id device created_at', 'la vue des appareils ne porte ni point d''envoi ni clé');
select is((select string_agg(attname, ' ' order by attnum) from pg_attribute where attrelid = 'public.my_notification_preferences'::regclass and attnum > 0),
  'type enabled', 'la vue des préférences ne porte que le type et son état');
select throws_ok($$select * from pg_temp.as_user('00000000-0000-4000-8000-0000000758aa', 'select endpoint from game.push_subscriptions')$$,
  '42501', null, 'Alice ne lit pas son point d''envoi');
select throws_ok($$select * from pg_temp.as_user('00000000-0000-4000-8000-0000000758aa', 'select p256dh || auth from game.push_subscriptions')$$,
  '42501', null, 'ni ses clés');

-- Visiteur anonyme : rien.
select ok(not exists (select 1 from unnest(array['game.push_subscriptions', 'game.notification_preferences', 'public.my_push_subscriptions',
  'public.my_notification_preferences']) v where has_table_privilege('anon', v, 'select')), 'un visiteur anonyme n''a aucun droit de lecture');
select throws_ok($$select * from pg_temp.as_anon('select device from public.my_push_subscriptions')$$, '42501', null, 'ni sur les appareils');
select throws_ok($$select * from pg_temp.as_anon('select type from public.my_notification_preferences')$$, '42501', null, 'ni sur les préférences');

-- Écriture : aucune par un client, ni par les tables ni par les vues, ni par la fonction de retrait.
select ok(not exists (select 1 from unnest(array['game.push_subscriptions', 'game.notification_preferences', 'public.my_push_subscriptions',
  'public.my_notification_preferences']) v, unnest(array['anon', 'authenticated']) r,
  unnest(array['insert', 'update', 'delete', 'truncate', 'references', 'trigger']) p where has_table_privilege(r, v, p)),
  'aucun droit d''écriture client, sur les tables comme sur les vues');
select ok(not has_function_privilege('authenticated', 'game.remove_push_subscription(uuid)', 'execute')
  and not has_function_privilege('anon', 'game.remove_push_subscription(uuid)', 'execute'), 'aucun client ne retire un abonnement');
select throws_ok($$select * from pg_temp.as_user('00000000-0000-4000-8000-0000000758ac', format(
  'insert into game.push_subscriptions (user_id, endpoint, p256dh, auth, device) values (%L, %L, %L, %L, %L) returning device',
  '00000000-0000-4000-8000-0000000758ac', 'https://fcm.googleapis.com/fcm/send/c1', (pg_temp.keys(5))[1], (pg_temp.keys(5))[2], 'Pirate'))$$,
  '42501', null, 'Carole ne s''abonne pas en direct');
select throws_ok($$select * from pg_temp.as_user('00000000-0000-4000-8000-0000000758ab',
  'update game.push_subscriptions set device = ''Volé'' returning device')$$, '42501', null, 'Bob ne renomme pas un appareil');
select throws_ok($$select * from pg_temp.as_user('00000000-0000-4000-8000-0000000758ab',
  'delete from game.push_subscriptions returning device')$$, '42501', null, 'ni ne le retire en direct');
select throws_ok($$select * from pg_temp.as_user('00000000-0000-4000-8000-0000000758ab',
  'select game.remove_push_subscription(''00000000-0000-7000-8000-0000000758a1'')::text')$$, '42501', null,
  'ni ne retire un appareil d''Alice par la fonction');
select throws_ok($$select * from pg_temp.as_user('00000000-0000-4000-8000-0000000758ab',
  'update game.notification_preferences set enabled = true returning type')$$, '42501', null, 'Bob ne règle pas ses préférences en direct');
select throws_ok($$select * from pg_temp.as_user('00000000-0000-4000-8000-0000000758ab',
  'insert into game.notification_preferences (user_id, type, enabled) values (''00000000-0000-4000-8000-0000000758aa'', ''omen'', false) returning type')$$,
  '42501', null, 'ni celles d''Alice');
select throws_ok($$select * from pg_temp.as_user('00000000-0000-4000-8000-0000000758aa',
  'update public.my_notification_preferences set enabled = true returning type')$$, '42501', null, 'ni par la vue');
select throws_ok($$select * from pg_temp.as_anon('delete from game.notification_preferences returning type')$$, '42501', null,
  'un visiteur anonyme n''écrit rien');
select is(pg_temp.devices() || ' / ' || pg_temp.prefs(), 'aF aS bC dE / a:omen=true a:order_executed=false b:ship_arrived=false',
  'rien n''a changé');

-- Aucune autre vue ni aucune diffusion ne porte ces données.
select is((select count(*) from pg_publication_tables where schemaname = 'game' and tablename in ('push_subscriptions', 'notification_preferences')),
  0::bigint, 'aucune publication ne les diffuse (Realtime)');
select is((select string_agg(distinct w.ev_class::regclass::text, ' ' order by w.ev_class::regclass::text)
           from pg_depend d join pg_rewrite w on w.oid = d.objid
           where d.classid = 'pg_rewrite'::regclass and d.refobjid in ('game.push_subscriptions'::regclass, 'game.notification_preferences'::regclass)
             and w.ev_class not in ('public.my_push_subscriptions'::regclass, 'public.my_notification_preferences'::regclass)),
  null, 'aucune autre vue ne dépend des tables');

-- Service (commandes `notifications.*`, moteur) : il lit tout, abonne, règle et retire, rien d'autre.
select is((select count(*) from pg_temp.as_service('select endpoint || p256dh || auth from game.push_subscriptions')), 4::bigint,
  'le service lit les points d''envoi et les clés');
select lives_ok($$select * from pg_temp.as_service(format(
  'insert into game.push_subscriptions (user_id, endpoint, p256dh, auth, device) values (%L, %L, %L, %L, %L) returning device',
  '00000000-0000-4000-8000-0000000758ac', 'https://updates.push.services.mozilla.com/wpush/v2/c1', (pg_temp.keys(5))[1], (pg_temp.keys(5))[2], 'Firefox'))$$,
  'le service abonne un appareil de Carole');
select is((select created_at = now() from game.push_subscriptions where user_id = '00000000-0000-4000-8000-0000000758ac'), true,
  'daté par la base');
select throws_ok($$select * from pg_temp.as_service(format(
  'insert into game.push_subscriptions (user_id, endpoint, p256dh, auth, device) values (%L, %L, %L, %L, %L) returning device',
  '00000000-0000-4000-8000-0000000758ac', 'https://fcm.googleapis.com/fcm/send/b1', (pg_temp.keys(5))[1], (pg_temp.keys(5))[2], 'Copie'))$$,
  '23505', null, 'un point d''envoi n''appartient qu''à un compte');
select throws_ok(format($$select * from pg_temp.as_service(format(
  'insert into game.push_subscriptions (user_id, endpoint, p256dh, auth, device) values (%%L, %%L, %%L, %%L, %%L) returning device',
  '00000000-0000-4000-8000-0000000758ac', %L, %L, %L, %L))$$, e, k, a, d), '23514', null, why)
from (values
  ('http://fcm.googleapis.com/fcm/send/x', 'B' || repeat('A', 86), repeat('A', 22), 'Firefox', 'un point d''envoi en https seulement'),
  ('https://fcm.googleapis.com:8443/fcm/send/x', 'B' || repeat('A', 86), repeat('A', 22), 'Firefox', 'sans port'),
  ('https://user@fcm.googleapis.com/fcm/send/x', 'B' || repeat('A', 86), repeat('A', 22), 'Firefox', 'sans compte dans l''adresse'),
  ('https://fcm.googleapis.com/' || repeat('x', 2030), 'B' || repeat('A', 86), repeat('A', 22), 'Firefox', 'au plus 2 048 octets'),
  ('https://fcm.googleapis.com/fcm/send/x', 'A' || repeat('A', 86), repeat('A', 22), 'Firefox', 'une clé p256dh non compressée'),
  ('https://fcm.googleapis.com/fcm/send/x', 'B' || repeat('A', 85) || 'B', repeat('A', 22), 'Firefox', 'de 65 octets exactement'),
  ('https://fcm.googleapis.com/fcm/send/x', 'B' || repeat('A', 86), repeat('A', 21) || 'B', 'Firefox', 'une clé auth de 16 octets'),
  ('https://fcm.googleapis.com/fcm/send/x', 'B' || repeat('A', 86), repeat('A', 22), '', 'un appareil nommé'),
  ('https://fcm.googleapis.com/fcm/send/x', 'B' || repeat('A', 86), repeat('A', 22), repeat('é', 65), 'en 64 caractères au plus'),
  ('https://fcm.googleapis.com/fcm/send/x', 'B' || repeat('A', 86), repeat('A', 22), E'Fire\nfox', 'sans caractère de contrôle')
) v (e, k, a, d, why);
select throws_ok($$select * from pg_temp.as_service($s$insert into game.push_subscriptions (id, user_id, endpoint, p256dh, auth, device)
  values (gen_random_uuid(), '00000000-0000-4000-8000-0000000758ac', 'https://fcm.googleapis.com/fcm/send/c2', 'x', 'x', 'x') returning device$s$)$$,
  '42501', null, 'le service ne choisit pas l''identifiant');
select throws_ok($$select * from pg_temp.as_service($s$update game.push_subscriptions set user_id = '00000000-0000-4000-8000-0000000758ab'
  where user_id = '00000000-0000-4000-8000-0000000758aa' returning device$s$)$$, '42501', null, 'un abonnement ne change pas de compte');
select throws_ok($$select * from pg_temp.as_service($s$update game.push_subscriptions set endpoint = 'https://evil.example/x' returning device$s$)$$,
  '42501', null, 'ni de point d''envoi');
select throws_ok($$select * from pg_temp.as_service($s$delete from game.push_subscriptions returning device$s$)$$, '42501', null,
  'le service ne supprime rien en direct');
select is((select string_agg(x, ' ') from pg_temp.as_service($s$select game.remove_push_subscription('00000000-0000-7000-8000-0000000758a2')::text$s$) x),
  '00000000-0000-4000-8000-0000000758aa', 'il retire un appareil par la fonction, qui rend son compte');
select is((select string_agg(coalesce(x, 'nul'), ' ') from pg_temp.as_service($s$select game.remove_push_subscription('00000000-0000-7000-8000-0000000758a2')::text$s$) x),
  'nul', 'un abonnement déjà retiré : rien');
select is(pg_temp.devices(), 'aF bC cF dE', 'un seul appareil retiré');
select lives_ok($$select * from pg_temp.as_service($s$insert into game.notification_preferences (user_id, type, enabled)
  values ('00000000-0000-4000-8000-0000000758ac', 'vote_opened', false), ('00000000-0000-4000-8000-0000000758ab', 'ship_arrived', true)
  on conflict (user_id, type) do update set enabled = excluded.enabled returning type$s$)$$, 'le service pose et change une préférence');
select throws_ok($$select * from pg_temp.as_service($s$insert into game.notification_preferences (user_id, type, enabled)
  values ('00000000-0000-4000-8000-0000000758ac', 'newsletter', true) returning type$s$)$$, '23514', null, 'aucun type inconnu');
select throws_ok($$select * from pg_temp.as_service($s$update game.notification_preferences set type = 'omen' returning type$s$)$$,
  '42501', null, 'une préférence ne change pas de type');
select throws_ok($$select * from pg_temp.as_service($s$update game.notification_preferences set user_id = '00000000-0000-4000-8000-0000000758ad' returning type$s$)$$,
  '42501', null, 'ni de compte');
select throws_ok($$select * from pg_temp.as_service($s$delete from game.notification_preferences returning type$s$)$$, '42501', null,
  'ni ne s''efface');

-- Effacement du compte : ses appareils et ses préférences partent avec lui.
delete from auth.users where id = '00000000-0000-4000-8000-0000000758aa';
select is(pg_temp.devices() || ' / ' || pg_temp.prefs(), 'bC cF dE / b:ship_arrived=true c:vote_opened=false',
  'tout part avec le compte, le reste demeure');

select * from finish();
rollback;
