begin;
select plan(43);

-- Âge déclaré (#750) : Alice (a, née en mars 2008), Bob (b, né en juillet 2010), Carole (c, compte d'avant #750, sans
-- déclaration), et l'équipe : Daphné (d, super-administratrice), Eudore (e, support, né en mai 1990) et Phédon (f,
-- modérateur).
insert into auth.users (id, email)
select ('00000000-0000-4000-8000-0000000750a' || n)::uuid, 'age-' || n || '@example.test' from unnest(array['a', 'b', 'c', 'd', 'e', 'f']) n;
insert into admin.roles (user_id, role, granted_by) values
  ('00000000-0000-4000-8000-0000000750ad', 'super_admin', null),
  ('00000000-0000-4000-8000-0000000750ae', 'support', '00000000-0000-4000-8000-0000000750ad'),
  ('00000000-0000-4000-8000-0000000750af', 'moderator', '00000000-0000-4000-8000-0000000750ad');
insert into game.birth_declarations (user_id, birth_year, birth_month) values
  ('00000000-0000-4000-8000-0000000750aa', 2008, 3),
  ('00000000-0000-4000-8000-0000000750ab', 2010, 7),
  ('00000000-0000-4000-8000-0000000750ae', 1990, 5);

create function pg_temp.as_user(id text, statement text) returns setof text language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', id, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
  return query execute statement;
  perform set_config('role', 'none', true);
end $$;
create function pg_temp.as_service(statement text) returns void language plpgsql as $$
begin
  perform set_config('role', 'oikos_service', true);
  execute statement;
  perform set_config('role', 'none', true);
end $$;
create function pg_temp.birth(who text) returns text language sql as $$
  select birth_year || '-' || birth_month || ':' || (corrected_at is not null) || ':' || coalesce(right(corrected_by::text, 2), '-')
  from game.birth_declarations where user_id = ('00000000-0000-4000-8000-0000000750a' || who)::uuid
$$;

-- Lecture : le compte lit sa propre déclaration, et aucune autre.
select ok((select relrowsecurity from pg_class where oid = 'game.birth_declarations'::regclass), 'règles par ligne actives');
select is((select string_agg(x, ' ') from pg_temp.as_user('00000000-0000-4000-8000-0000000750aa',
  $$select birth_year || '-' || birth_month from public.my_birth$$) x), '2008-3', 'Alice lit sa déclaration');
select is((select string_agg(x, ' ') from pg_temp.as_user('00000000-0000-4000-8000-0000000750ab',
  $$select birth_year || '-' || birth_month from public.my_birth$$) x), '2010-7', 'Bob lit la sienne, pas celle d''Alice');
select is((select count(*) from pg_temp.as_user('00000000-0000-4000-8000-0000000750ac', $$select birth_year::text from public.my_birth$$)),
  0::bigint, 'Carole, sans déclaration, ne lit rien');
select is((select string_agg(x, ' ') from pg_temp.as_user('00000000-0000-4000-8000-0000000750ab',
  $$select user_id::text from game.birth_declarations$$) x), '00000000-0000-4000-8000-0000000750ab',
  'lecture directe de la table, par la règle par ligne : Bob ne voit que sa ligne');
select is((select count(*) from pg_temp.as_user('00000000-0000-4000-8000-0000000750ab',
  $$select birth_year::text from game.birth_declarations where user_id = '00000000-0000-4000-8000-0000000750aa'$$)),
  0::bigint, 'même en la nommant, Bob ne lit pas la ligne d''Alice');
select is((select count(*) from pg_temp.as_user('00000000-0000-4000-8000-0000000750ad', $$select birth_year::text from public.my_birth$$)),
  0::bigint, 'un rôle d''Olympe ne lit rien par la vue du joueur');
select throws_ok($$select * from pg_temp.as_user('00000000-0000-4000-8000-0000000750aa', 'select corrected_by::text from game.birth_declarations')$$,
  '42501', null, 'le compte ne lit pas qui a corrigé sa déclaration');
select throws_ok($$select * from pg_temp.as_user('00000000-0000-4000-8000-0000000750aa', 'select declared_at::text from game.birth_declarations')$$,
  '42501', null, 'ni sa date');
select ok(not has_table_privilege('anon', 'game.birth_declarations', 'select') and not has_table_privilege('anon', 'public.my_birth', 'select'),
  'un visiteur anonyme ne lit rien');

-- Écriture : aucune par le joueur, ni par la table ni par la vue.
select ok(not exists (select 1 from unnest(array['game.birth_declarations', 'public.my_birth']) v,
  unnest(array['insert', 'update', 'delete', 'truncate']) p where has_table_privilege('authenticated', v, p)),
  'un joueur n''écrit aucune déclaration');
select throws_ok($$select * from pg_temp.as_user('00000000-0000-4000-8000-0000000750ab',
  'update game.birth_declarations set birth_year = 1980 returning user_id::text')$$, '42501', null, 'Bob ne se vieillit pas lui-même');
select throws_ok($$select * from pg_temp.as_user('00000000-0000-4000-8000-0000000750ab',
  'insert into game.birth_declarations (user_id, birth_year, birth_month) values (''00000000-0000-4000-8000-0000000750ac'', 1980, 1) returning user_id::text')$$,
  '42501', null, 'ni ne déclare pour Carole');

-- Aucune autre vue ni aucune diffusion ne porte la donnée.
select is((select count(*) from pg_publication_tables where schemaname = 'game' and tablename = 'birth_declarations'),
  0::bigint, 'aucune publication ne la diffuse (Realtime)');
select is((select string_agg(c.relname || '.' || a.attname, ' ' order by c.relname, a.attname)
           from pg_attribute a join pg_class c on c.oid = a.attrelid
           where c.relnamespace = 'public'::regnamespace and c.relkind in ('v', 'm', 'r') and a.attnum > 0 and not a.attisdropped
             and a.attname like '%birth%'),
  'my_birth.birth_month my_birth.birth_year', 'seule my_birth a une colonne de naissance dans public');
select is((select string_agg(distinct d.refobjid::regclass::text, ' ')
           from pg_depend d join pg_rewrite w on w.oid = d.objid
           where d.classid = 'pg_rewrite'::regclass and d.refobjid = 'game.birth_declarations'::regclass
             and w.ev_class <> 'public.my_birth'::regclass),
  null, 'aucune autre vue ne dépend de la table');

-- La base garde le sens des corrections, comme les commandes.
select throws_ok($$insert into game.birth_declarations (user_id, birth_year, birth_month, declared_at)
  values ('00000000-0000-4000-8000-0000000750ac', 1990, 1, now() - interval '1 day')$$,
  '23001', 'a birth is declared now, uncorrected', 'une déclaration naît maintenant, même posée par le propriétaire');
select throws_ok($$select pg_temp.as_service($s$insert into game.birth_declarations (user_id, birth_year, birth_month, corrected_by)
  values ('00000000-0000-4000-8000-0000000750ac', 1990, 1, '00000000-0000-4000-8000-0000000750ae')$s$)$$,
  '42501', null, 'le service ne pose pas d''auteur de correction à la déclaration (colonne fermée)');
select lives_ok($$select pg_temp.as_service($s$update game.birth_declarations set birth_month = 9
  where user_id = '00000000-0000-4000-8000-0000000750ab'$s$)$$, 'Bob se déclare plus jeune');
select is(pg_temp.birth('b'), '2010-9:true:-', 'la correction est datée, sans auteur d''équipe');
select throws_ok($$select pg_temp.as_service($s$update game.birth_declarations set birth_month = 8
  where user_id = '00000000-0000-4000-8000-0000000750ab'$s$)$$,
  '23514', 'only the team declares an older birth', 'il ne se vieillit pas, même d''un mois');
select throws_ok($$select pg_temp.as_service($s$update game.birth_declarations set birth_year = 2007, corrected_by = '00000000-0000-4000-8000-0000000750af'
  where user_id = '00000000-0000-4000-8000-0000000750aa'$s$)$$,
  '23514', 'only the team declares an older birth', 'un modérateur ne vieillit pas une déclaration');
select throws_ok($$select pg_temp.as_service($s$update game.birth_declarations set birth_year = 1980, corrected_by = '00000000-0000-4000-8000-0000000750ae'
  where user_id = '00000000-0000-4000-8000-0000000750ae'$s$)$$,
  '23514', 'only the team declares an older birth', 'le support ne vieillit pas sa propre déclaration');
select lives_ok($$select pg_temp.as_service($s$update game.birth_declarations set birth_year = 2007, corrected_by = '00000000-0000-4000-8000-0000000750ae'
  where user_id = '00000000-0000-4000-8000-0000000750aa'$s$)$$, 'le support vieillit celle d''Alice');
select is(pg_temp.birth('a'), '2007-3:true:ae', 'datée, avec son auteur');
select throws_ok($$select pg_temp.as_service($s$update game.birth_declarations set birth_year = 2009, corrected_by = '00000000-0000-4000-8000-0000000750ad'
  where user_id = '00000000-0000-4000-8000-0000000750aa'$s$)$$,
  '23514', 'the account itself declares a younger birth', 'l''équipe ne rajeunit pas une déclaration : le compte le fait');
select throws_ok($$select pg_temp.as_service($s$update game.birth_declarations set corrected_by = '00000000-0000-4000-8000-0000000750ad'
  where user_id = '00000000-0000-4000-8000-0000000750aa'$s$)$$,
  '23001', 'a correction changes the birth', 'ni ne se nomme auteur sans rien corriger');
-- L'équipe vieillit, puis le compte rajeunit : il efface l'auteur de la correction précédente.
select throws_ok($$select pg_temp.as_service($s$update game.birth_declarations set birth_month = 6
  where user_id = '00000000-0000-4000-8000-0000000750aa'$s$)$$,
  '23514', 'the account itself declares a younger birth', 'Alice ne rajeunit pas sous le nom du support');
select lives_ok($$select pg_temp.as_service($s$update game.birth_declarations set birth_month = 6, corrected_by = null
  where user_id = '00000000-0000-4000-8000-0000000750aa'$s$)$$, 'Alice rajeunit après le support');
select is(pg_temp.birth('a'), '2007-6:true:-', 'datée de nouveau, sans auteur d''équipe');
select throws_ok($$select pg_temp.as_service($s$update game.birth_declarations set user_id = '00000000-0000-4000-8000-0000000750ac'$s$)$$,
  '42501', null, 'une déclaration ne change pas de compte');
select throws_ok($$select pg_temp.as_service($s$delete from game.birth_declarations$s$)$$, '42501', null, 'le service n''en supprime aucune');
select throws_ok($$select pg_temp.as_service($s$insert into game.birth_declarations (user_id, birth_year, birth_month)
  values ('00000000-0000-4000-8000-0000000750ac', 1990, 13)$s$)$$, '23514', null, 'un mois va de 1 à 12');

-- Naissance dans l'avenir : refusée au-delà du mois en cours au fuseau le plus avancé (UTC+14).
select throws_ok($$select pg_temp.as_service($s$insert into game.birth_declarations (user_id, birth_year, birth_month)
  values ('00000000-0000-4000-8000-0000000750ac', 9999, 1)$s$)$$, '23514', 'a birth is not in the future', 'ni déclarée');
select throws_ok($$select pg_temp.as_service($s$update game.birth_declarations set birth_year = birth_year + 1000
  where user_id = '00000000-0000-4000-8000-0000000750ab'$s$)$$, '23514', 'a birth is not in the future', 'ni corrigée');
select lives_ok($$select pg_temp.as_service($s$insert into game.birth_declarations (user_id, birth_year, birth_month)
  select '00000000-0000-4000-8000-0000000750ac', extract(year from t), extract(month from t)
  from (select now() at time zone 'Etc/GMT-14' t) n$s$)$$, 'le mois en cours au fuseau le plus avancé passe');

-- Une déclaration par compte (#1319) : une seconde ne la remplace pas, même posée par le service.
select throws_ok($$select pg_temp.as_service($s$insert into game.birth_declarations (user_id, birth_year, birth_month)
  values ('00000000-0000-4000-8000-0000000750aa', 1950, 1)$s$)$$, '23505', null, 'une seconde déclaration est refusée');
select lives_ok($$select pg_temp.as_service($s$insert into game.birth_declarations (user_id, birth_year, birth_month)
  values ('00000000-0000-4000-8000-0000000750aa', 1950, 1) on conflict (user_id) do nothing$s$)$$,
  'déclarer sans conflit ne lève rien');
select is(pg_temp.birth('a'), '2007-6:true:-', 'et la première déclaration reste, telle quelle');

-- Aucune fonction ne lit la table : seules l'API et la vue du compte la lisent.
select is((select string_agg(p.oid::regprocedure::text, ' ') from pg_proc p
           where p.prosrc ~ 'birth_declarations([^_]|$)' and p.pronamespace <> pg_my_temp_schema()), null, 'aucune fonction ne lit birth_declarations');

-- Effacement d'un compte de l'équipe : ses corrections restent, sans auteur ; sa propre déclaration part.
select lives_ok($$select pg_temp.as_service($s$update game.birth_declarations set birth_month = 1, corrected_by = '00000000-0000-4000-8000-0000000750ae'
  where user_id = '00000000-0000-4000-8000-0000000750ab'$s$)$$, 'le support vieillit Bob');
delete from admin.roles where user_id = '00000000-0000-4000-8000-0000000750ae';
delete from auth.users where id = '00000000-0000-4000-8000-0000000750ae';
select is(pg_temp.birth('b') || ' ' || coalesce(pg_temp.birth('e'), '-'), '2010-1:true:- -', 'la correction reste, sans auteur');

-- Effacement du compte : sa déclaration part avec lui.
delete from auth.users where id = '00000000-0000-4000-8000-0000000750ab';
select is(pg_temp.birth('b'), null, 'la déclaration part avec le compte');

select * from finish();
rollback;
