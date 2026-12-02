begin;
select plan(39);

-- File des notifications (#759) : Alice (a, deux notifications, l'une poussée), Bob (b, une) et Carole (c, aucune).
insert into auth.users (id, email)
select ('00000000-0000-4000-8000-0000000759a' || n)::uuid, 'queue-' || n || '@example.test' from unnest(array['a', 'b', 'c']) n;
insert into game.push_subscriptions (id, user_id, endpoint, p256dh, auth, device) values
  ('00000000-0000-7000-8000-0000000759a1', '00000000-0000-4000-8000-0000000759aa', 'https://fcm.googleapis.com/fcm/send/q1',
   'B' || repeat('A', 85) || 'A', repeat('A', 21) || 'Q', 'Firefox');
insert into game.notification_pushes (id, user_id, notifications, created_at) values
  ('00000000-0000-7000-8000-0000000759f1', '00000000-0000-4000-8000-0000000759aa', 1, now() - interval '40 days');
insert into game.notifications (id, user_id, type, event_id, params, created_at, push_status, push_id) values
  ('00000000-0000-7000-8000-0000000759b1', '00000000-0000-4000-8000-0000000759aa', 'ship_arrived', '00000000-0000-7000-8000-0000000759e1',
   '{"city": "kalliste"}', now() - interval '40 days', 'pushed', '00000000-0000-7000-8000-0000000759f1'),
  ('00000000-0000-7000-8000-0000000759b2', '00000000-0000-4000-8000-0000000759aa', 'omen', '00000000-0000-7000-8000-0000000759e2',
   '{}', now(), 'pending', null),
  ('00000000-0000-7000-8000-0000000759b3', '00000000-0000-4000-8000-0000000759ab', 'vote_opened', '00000000-0000-7000-8000-0000000759e2',
   '{"kind": "decree"}', now(), 'pending', null);
insert into game.push_deliveries (id, push_id, subscription_id) values
  ('00000000-0000-7000-8000-0000000759d1', '00000000-0000-7000-8000-0000000759f1', '00000000-0000-7000-8000-0000000759a1');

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
create function pg_temp.queue() returns text language sql as $$
  select coalesce(string_agg(right(user_id::text, 1) || ':' || type || ':' || push_status, ' ' order by user_id, id), '') from game.notifications
  where user_id::text like '00000000-0000-4000-8000-0000000759a_'
$$;

-- Lecture : chaque compte lit sa liste, lue ou non, et rien d'autre ; ni l'envoi, ni l'événement, ni le curseur.
select ok((select bool_and(relrowsecurity) from pg_class where oid in ('game.notifications'::regclass, 'game.notification_pushes'::regclass,
  'game.push_deliveries'::regclass, 'game.event_cursors'::regclass)), 'règles par ligne actives sur les quatre tables');
select is((select string_agg(tablename || '.' || policyname || ':' || cmd || ':' || array_to_string(roles, ','), ' ' order by tablename, policyname)
           from pg_policies where schemaname = 'game' and tablename in ('notifications', 'notification_pushes', 'push_deliveries', 'event_cursors')),
  'event_cursors.service_all:ALL:oikos_service notification_pushes.service_all:ALL:oikos_service notifications.notifications_read_own:SELECT:authenticated '
    || 'notifications.service_all:ALL:oikos_service push_deliveries.service_all:ALL:oikos_service',
  'la lecture de la liste par le compte, le service partout');
select is((select string_agg(x, ' ') from pg_temp.as_user('00000000-0000-4000-8000-0000000759aa',
  'select type || ''/'' || (read_at is null) from public.my_notifications order by id') x), 'ship_arrived/true omen/true', 'Alice lit ses deux notifications');
select is((select string_agg(x, ' ') from pg_temp.as_user('00000000-0000-4000-8000-0000000759ab',
  'select params::text from public.my_notifications') x), '{"kind": "decree"}', 'Bob ne lit que la sienne');
select is((select count(*) from pg_temp.as_user('00000000-0000-4000-8000-0000000759ab',
  $$select type from game.notifications where user_id = '00000000-0000-4000-8000-0000000759aa'$$)), 0::bigint,
  'même en la nommant dans la table, Bob ne lit pas celle d''Alice');
select is((select count(*) from pg_temp.as_user('00000000-0000-4000-8000-0000000759ac', 'select type from public.my_notifications')),
  0::bigint, 'Carole ne lit rien');
select is((select string_agg(attname, ' ' order by attnum) from pg_attribute where attrelid = 'public.my_notifications'::regclass and attnum > 0),
  'id type params created_at read_at', 'la vue ne porte ni le compte, ni l''événement, ni l''envoi');
select throws_ok($$select * from pg_temp.as_user('00000000-0000-4000-8000-0000000759aa', 'select push_status from game.notifications')$$,
  '42501', null, 'Alice ne lit pas l''état de la poussée');
select throws_ok($$select * from pg_temp.as_user('00000000-0000-4000-8000-0000000759aa', 'select event_id::text from game.notifications')$$,
  '42501', null, 'ni l''événement source');
select ok(not exists (select 1 from unnest(array['game.notification_pushes', 'game.push_deliveries', 'game.event_cursors']) v,
  unnest(array['anon', 'authenticated']) r where has_table_privilege(r, v, 'select')), 'aucun client ne lit les envois ni le curseur');
select throws_ok($$select * from pg_temp.as_user('00000000-0000-4000-8000-0000000759aa', 'select status from game.push_deliveries')$$,
  '42501', null, 'pas même ses propres envois');
select ok(not has_table_privilege('anon', 'game.notifications', 'select') and not has_table_privilege('anon', 'public.my_notifications', 'select'),
  'un visiteur anonyme ne lit rien');
select throws_ok($$select * from pg_temp.as_anon('select type from public.my_notifications')$$, '42501', null, 'pas même par la vue');

-- Écriture : aucune par un client, ni par les tables ni par la vue, ni par la purge.
select ok(not exists (select 1 from unnest(array['game.notifications', 'game.notification_pushes', 'game.push_deliveries', 'game.event_cursors',
  'public.my_notifications']) v, unnest(array['anon', 'authenticated']) r,
  unnest(array['insert', 'update', 'delete', 'truncate', 'references', 'trigger']) p where has_table_privilege(r, v, p)),
  'aucun droit d''écriture client, sur les tables comme sur la vue');
select throws_ok($$select * from pg_temp.as_user('00000000-0000-4000-8000-0000000759ab',
  'update public.my_notifications set read_at = now() returning type')$$, '42501', null, 'Bob ne marque rien lu en direct');
select throws_ok($$select * from pg_temp.as_user('00000000-0000-4000-8000-0000000759ab',
  $s$insert into game.notifications (user_id, type, event_id, params) values ('00000000-0000-4000-8000-0000000759aa', 'omen',
  gen_random_uuid(), '{}') returning type$s$)$$, '42501', null, 'ni n''écrit une notification à Alice');
select ok(not has_function_privilege('authenticated', 'game.purge_notifications(timestamptz)', 'execute')
  and not has_function_privilege('anon', 'game.purge_notifications(timestamptz)', 'execute'), 'aucun client ne purge');

-- Service (moteur) : une notification par événement et par compte, d'un type connu, puis seul son état change.
select throws_ok($$select * from pg_temp.as_service($s$insert into game.notifications (user_id, type, event_id, params)
  values ('00000000-0000-4000-8000-0000000759aa', 'omen', '00000000-0000-7000-8000-0000000759e2', '{}') returning type$s$)$$,
  '23505', null, 'un événement rejoué ne donne pas une seconde notification au même compte');
select lives_ok($$select * from pg_temp.as_service($s$insert into game.notifications (user_id, type, event_id, params)
  values ('00000000-0000-4000-8000-0000000759ac', 'omen', '00000000-0000-7000-8000-0000000759e2', '{}') returning type$s$)$$,
  'le même événement notifie un autre compte');
select throws_ok(format($$select * from pg_temp.as_service(%L)$$, s), '23514', null, why)
from (values
  ($s$insert into game.notifications (user_id, type, event_id, params) values ('00000000-0000-4000-8000-0000000759ac', 'newsletter', gen_random_uuid(), '{}') returning type$s$,
   'aucun type inconnu'),
  ($s$insert into game.notifications (user_id, type, event_id, params) values ('00000000-0000-4000-8000-0000000759ac', 'omen', gen_random_uuid(), '[]') returning type$s$,
   'des variables en objet'),
  ($s$insert into game.notifications (user_id, type, event_id, params) values ('00000000-0000-4000-8000-0000000759ac', 'omen', gen_random_uuid(),
   jsonb_build_object('x', repeat('x', 2048))) returning type$s$, 'de 2 048 octets au plus'),
  ($s$update game.notifications set push_status = 'pushed' where id = '00000000-0000-7000-8000-0000000759b2' returning type$s$,
   'une notification poussée l''est par un envoi'),
  ($s$update game.push_deliveries set status = 'lost' returning status$s$, 'un état d''envoi connu')
) v (s, why);
select throws_ok(format($$select * from pg_temp.as_service(%L)$$, s), '42501', null, why)
from (values
  ($s$update game.notifications set user_id = '00000000-0000-4000-8000-0000000759ac' returning type$s$, 'une notification ne change pas de compte'),
  ($s$update game.notifications set params = '{}' returning type$s$, 'ni de variables'),
  ($s$update game.notifications set read_at = now() returning type$s$, 'le service ne la marque pas lue'),
  ($s$delete from game.notifications returning type$s$, 'ni ne la supprime en direct'),
  ($s$update game.push_deliveries set subscription_id = '00000000-0000-7000-8000-0000000759a1' returning status$s$, 'un envoi ne change pas d''appareil'),
  ($s$insert into game.event_cursors (consumer, seq) values ('autre', 0) returning consumer$s$, 'le service ne crée pas de curseur')
) v (s, why);
select lives_ok($$select * from pg_temp.as_service($s$update game.push_deliveries set status = 'sent', attempts = 1, updated_at = now()
  returning status$s$)$$, 'le service note l''issue d''un envoi');
select lives_ok($$select * from pg_temp.as_service($s$update game.event_cursors set seq = seq + 1, stuck_since = now(),
  stuck_seq = seq + 3 where consumer = 'notifications' returning consumer$s$)$$, 'et avance le curseur posé par la migration');
select throws_ok($$select * from pg_temp.as_service($s$update game.event_cursors set stuck_seq = null
  where consumer = 'notifications' returning consumer$s$)$$, '23514', null, 'une attente porte le plus haut rang lu à son début');
select throws_ok($$select * from pg_temp.as_service($s$update game.event_cursors set stuck_seq = seq
  where consumer = 'notifications' returning consumer$s$)$$, '23514', null, 'au-delà du curseur');

-- Purge : jamais le dernier jour ; elle emporte les envois et leurs envois par appareil.
select throws_ok($$select * from pg_temp.as_service('select game.purge_notifications(now() - interval ''23 hours'')::text')$$,
  '23514', null, 'rien du dernier jour');
select is((select string_agg(x, ' ') from pg_temp.as_service('select game.purge_notifications(now() - interval ''30 days'')::text') x),
  '1', 'la purge rend le nombre de notifications retirées');
select is(pg_temp.queue() || ' / ' || (select count(*) from game.notification_pushes where user_id = '00000000-0000-4000-8000-0000000759aa')
  || ' / ' || (select count(*) from game.push_deliveries where id = '00000000-0000-7000-8000-0000000759d1'),
  'a:omen:pending b:vote_opened:pending c:omen:pending / 0 / 0', 'la notification ancienne part avec son envoi, les récentes restent');

-- Aucune autre vue ni aucune diffusion ne porte ces données.
select is((select count(*) from pg_publication_tables where schemaname = 'game'
  and tablename in ('notifications', 'notification_pushes', 'push_deliveries', 'event_cursors')), 0::bigint, 'aucune publication ne les diffuse');

-- Effacement du compte : ses notifications partent avec lui.
delete from auth.users where id = '00000000-0000-4000-8000-0000000759aa';
select is(pg_temp.queue(), 'b:vote_opened:pending c:omen:pending', 'tout part avec le compte, le reste demeure');

select * from finish();
rollback;
