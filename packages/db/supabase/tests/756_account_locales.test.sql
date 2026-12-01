begin;
select plan(31);

-- Langue du compte (#756) : Alice (a, anglais), Bob (b, français), Carole (c, sans choix encore) et Daphné (d,
-- super-administratrice, anglais).
insert into auth.users (id, email)
select ('00000000-0000-4000-8000-0000000756a' || n)::uuid, 'locale-' || n || '@example.test' from unnest(array['a', 'b', 'c', 'd']) n;
insert into admin.roles (user_id, role, granted_by) values ('00000000-0000-4000-8000-0000000756ad', 'super_admin', null);
insert into game.account_locales (user_id, locale) values
  ('00000000-0000-4000-8000-0000000756aa', 'en'),
  ('00000000-0000-4000-8000-0000000756ab', 'fr'),
  ('00000000-0000-4000-8000-0000000756ad', 'en');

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
create function pg_temp.locale(who text) returns text language sql as $$
  select locale from game.account_locales where user_id = ('00000000-0000-4000-8000-0000000756a' || who)::uuid
$$;

-- Lecture : le compte lit sa propre langue, et aucune autre.
select ok((select relrowsecurity from pg_class where oid = 'game.account_locales'::regclass), 'règles par ligne actives');
select is((select string_agg(policyname || ':' || cmd || ':' || array_to_string(roles, ','), ' ' order by policyname)
           from pg_policies where schemaname = 'game' and tablename = 'account_locales'),
  'account_locales_read_own:SELECT:authenticated service_all:ALL:oikos_service', 'deux règles : la lecture du compte, et le service');
select is((select string_agg(x, ' ') from pg_temp.as_user('00000000-0000-4000-8000-0000000756aa', 'select locale from public.my_locale') x),
  'en', 'Alice lit sa langue');
select is((select string_agg(x, ' ') from pg_temp.as_user('00000000-0000-4000-8000-0000000756ab', 'select locale from public.my_locale') x),
  'fr', 'Bob lit la sienne, pas celle d''Alice');
select is((select count(*) from pg_temp.as_user('00000000-0000-4000-8000-0000000756ac', 'select locale from public.my_locale')),
  0::bigint, 'Carole, sans choix, ne lit rien');
select is((select string_agg(x, ' ') from pg_temp.as_user('00000000-0000-4000-8000-0000000756ab',
  'select user_id::text from game.account_locales') x), '00000000-0000-4000-8000-0000000756ab',
  'lecture directe de la table, par la règle par ligne : Bob ne voit que sa ligne');
select is((select count(*) from pg_temp.as_user('00000000-0000-4000-8000-0000000756ab',
  $$select locale from game.account_locales where user_id = '00000000-0000-4000-8000-0000000756aa'$$)),
  0::bigint, 'même en la nommant, Bob ne lit pas la langue d''Alice');
select is((select string_agg(x, ' ') from pg_temp.as_user('00000000-0000-4000-8000-0000000756ad',
  'select locale from game.account_locales') x), 'en', 'une super-administratrice ne lit que la sienne');
select is((select count(*) from pg_temp.as_user('00000000-0000-4000-8000-0000000756ac', 'select locale from game.account_locales')),
  0::bigint, 'Carole ne lit aucune ligne de la table');

-- Visiteur anonyme : rien, ni par la vue ni par la table.
select ok(not has_table_privilege('anon', 'game.account_locales', 'select') and not has_table_privilege('anon', 'public.my_locale', 'select'),
  'un visiteur anonyme n''a aucun droit de lecture');
select throws_ok($$select * from pg_temp.as_anon('select locale from public.my_locale')$$, '42501', null,
  'un visiteur anonyme ne lit pas la vue');
select throws_ok($$select * from pg_temp.as_anon('select locale from game.account_locales')$$, '42501', null,
  'ni la table');

-- Écriture : aucune par un compte, ni par la table ni par la vue ; un visiteur anonyme non plus.
select ok(not exists (select 1 from unnest(array['game.account_locales', 'public.my_locale']) v, unnest(array['anon', 'authenticated']) r,
  unnest(array['insert', 'update', 'delete', 'truncate', 'references', 'trigger']) p where has_table_privilege(r, v, p)),
  'aucun droit d''écriture client, sur la table comme sur la vue');
select throws_ok($$select * from pg_temp.as_user('00000000-0000-4000-8000-0000000756ab',
  'update game.account_locales set locale = ''en'' returning locale')$$, '42501', null, 'Bob ne change pas sa langue en direct');
select throws_ok($$select * from pg_temp.as_user('00000000-0000-4000-8000-0000000756ab',
  'update public.my_locale set locale = ''en'' returning locale')$$, '42501', null, 'ni par la vue');
select throws_ok($$select * from pg_temp.as_user('00000000-0000-4000-8000-0000000756ac',
  'insert into game.account_locales (user_id, locale) values (''00000000-0000-4000-8000-0000000756ac'', ''en'') returning locale')$$,
  '42501', null, 'Carole ne pose pas sa langue en direct');
select throws_ok($$select * from pg_temp.as_user('00000000-0000-4000-8000-0000000756ab',
  'insert into game.account_locales (user_id, locale) values (''00000000-0000-4000-8000-0000000756ac'', ''fr'') returning locale')$$,
  '42501', null, 'ni Bob pour elle');
select throws_ok($$select * from pg_temp.as_user('00000000-0000-4000-8000-0000000756aa',
  'delete from game.account_locales returning locale')$$, '42501', null, 'Alice n''efface pas sa langue');
select throws_ok($$select * from pg_temp.as_anon('update game.account_locales set locale = ''fr'' returning locale')$$, '42501', null,
  'un visiteur anonyme n''écrit rien');
select is(pg_temp.locale('a') || pg_temp.locale('b'), 'enfr', 'aucune langue n''a changé');

-- Aucune autre vue ni aucune diffusion ne porte la donnée.
select is((select count(*) from pg_publication_tables where schemaname = 'game' and tablename = 'account_locales'),
  0::bigint, 'aucune publication ne la diffuse (Realtime)');
select is((select string_agg(distinct d.refobjid::regclass::text, ' ')
           from pg_depend d join pg_rewrite w on w.oid = d.objid
           where d.classid = 'pg_rewrite'::regclass and d.refobjid = 'game.account_locales'::regclass
             and w.ev_class <> 'public.my_locale'::regclass),
  null, 'aucune autre vue ne dépend de la table');

-- Service (commande `account.setLocale`, moteur) : il lit toutes les langues, en pose et en change, rien d'autre.
select is((select string_agg(x, ' ' order by x) from pg_temp.as_service('select locale from game.account_locales') x),
  'en en fr', 'le service lit toutes les langues (notifications, courriels)');
select lives_ok($$select * from pg_temp.as_service($s$insert into game.account_locales (user_id, locale)
  values ('00000000-0000-4000-8000-0000000756ac', 'fr') on conflict (user_id) do update set locale = excluded.locale returning locale$s$)$$,
  'le service pose la langue de Carole');
select lives_ok($$select * from pg_temp.as_service($s$insert into game.account_locales (user_id, locale)
  values ('00000000-0000-4000-8000-0000000756ab', 'en') on conflict (user_id) do update set locale = excluded.locale returning locale$s$)$$,
  'et change celle de Bob, par la même écriture');
select is(pg_temp.locale('c') || pg_temp.locale('b'), 'fren', 'Carole en français, Bob en anglais');
select throws_ok($$select * from pg_temp.as_service($s$update game.account_locales set locale = 'de' returning locale$s$)$$,
  '23514', null, 'le français ou l''anglais, aucune autre langue');
select throws_ok($$select * from pg_temp.as_service($s$update game.account_locales set user_id = '00000000-0000-4000-8000-0000000756ad'
  where user_id = '00000000-0000-4000-8000-0000000756aa' returning locale$s$)$$, '42501', null, 'une langue ne change pas de compte');
select throws_ok($$select * from pg_temp.as_service($s$delete from game.account_locales returning locale$s$)$$, '42501', null,
  'le service n''en efface aucune');

-- Effacement du compte : sa langue part avec lui.
delete from auth.users where id = '00000000-0000-4000-8000-0000000756ab';
select is(pg_temp.locale('b'), null, 'la langue part avec le compte');
select is((select count(*) from game.account_locales where user_id::text like '00000000-0000-4000-8000-0000000756a_'), 3::bigint,
  'les autres restent');

select * from finish();
rollback;
