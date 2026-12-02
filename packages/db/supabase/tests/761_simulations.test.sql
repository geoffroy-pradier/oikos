begin;
select plan(26);

-- Simulations d'Olympe (#761) : Alice (a), joueuse, et Daphné (d), conceptrice de jeu, nommée par Eudore (e), super-administrateur.
insert into auth.users (id, email)
select ('00000000-0000-4000-8000-0000000761a' || n)::uuid, 'sim-' || n || '@example.test' from unnest(array['a', 'd', 'e']) n;
insert into admin.roles (user_id, role, granted_by) values
  ('00000000-0000-4000-8000-0000000761ae', 'super_admin', null),
  ('00000000-0000-4000-8000-0000000761ad', 'game_designer', '00000000-0000-4000-8000-0000000761ae');

create function pg_temp.as_user(id text, statement text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', id, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
  execute statement;
  perform set_config('role', 'none', true);
end $$;
create function pg_temp.as_service(statement text) returns void language plpgsql as $$
begin
  perform set_config('role', 'oikos_service', true);
  execute statement;
  perform set_config('role', 'none', true);
end $$;
create function pg_temp.request(seed text default 'graine-du-test-761') returns text language sql as $$
  select format($q$insert into admin.simulations (requested_by, candidate, days, seed)
    values ('00000000-0000-4000-8000-0000000761ad', '{"clock": {}}', 2, %L)$q$, seed)
$$;
create function pg_temp.advance(state text, extra text default '') returns text language sql as $$
  select format('update admin.simulations set state = %L %s where requested_by = ''00000000-0000-4000-8000-0000000761ad'' and state in (''queued'', ''running'')', state, extra)
$$;

-- Une simulation laissée active par un autre test est notée en échec : la place est libre (annulé à la fin).
update admin.simulations set state = 'running' where state = 'queued';
update admin.simulations set state = 'failed', error = 'pgTAP' where state = 'running';

-- Aucun client : ni le joueur, ni un compte de l'équipe, qui passe par l'API.
select ok((select relrowsecurity from pg_class where oid = 'admin.simulations'::regclass), 'règles par ligne actives');
select is((select count(*) from pg_policies where schemaname = 'admin' and tablename = 'simulations' and roles <> '{oikos_service}'),
  0::bigint, 'aucune règle pour les clients');
select is((select count(*) from unnest(array['anon', 'authenticated']) r, unnest(array['select', 'insert', 'update', 'delete', 'truncate']) p
           where case when p in ('select', 'insert', 'update') then has_any_column_privilege(r, 'admin.simulations', p)
                      else has_table_privilege(r, 'admin.simulations', p) end),
  0::bigint, 'aucun droit client, sur la table ni sur une colonne');
select lives_ok(format('select pg_temp.as_service(%L)', pg_temp.request()), 'le service inscrit une demande');
select throws_ok($$select pg_temp.as_user('00000000-0000-4000-8000-0000000761aa', 'select count(*) from admin.simulations')$$,
  '42501', null, 'la joueuse ne lit pas les simulations');
select throws_ok($$select pg_temp.as_user('00000000-0000-4000-8000-0000000761ad', 'select report from admin.simulations')$$,
  '42501', null, 'la conceptrice non plus, en direct : elle lit par l''API');
select throws_ok(format('select pg_temp.as_user(%L, %L)', '00000000-0000-4000-8000-0000000761aa', pg_temp.request('graine-de-la-joueuse')),
  '42501', null, 'la joueuse n''écrit aucune demande');
select throws_ok($$select pg_temp.as_user('00000000-0000-4000-8000-0000000761ad', 'update admin.simulations set state = ''running''')$$,
  '42501', null, 'la conceptrice ne fait pas avancer une simulation');
select throws_ok($$select pg_temp.as_user('00000000-0000-4000-8000-0000000761aa', 'delete from admin.simulations')$$,
  '42501', null, 'ni ne la supprime');

-- Le service : une seule à la fois, rien d'autre que l'état, le rapport et l'erreur, et jamais de suppression.
select throws_ok(format('select pg_temp.as_service(%L)', pg_temp.request('graine-de-la-seconde')),
  '23505', null, 'une seconde demande attend que la première soit finie');
select throws_ok($$select pg_temp.as_service('insert into admin.simulations (requested_by, candidate, days, seed, state) values (''00000000-0000-4000-8000-0000000761ad'', ''{}'', 2, ''graine-du-test-761'', ''done'')')$$,
  '42501', null, 'le service n''inscrit pas une simulation déjà finie');
select throws_ok($$select pg_temp.as_service('update admin.simulations set days = 30')$$, '42501', null, 'ni ne change ses jours');
select throws_ok($$select pg_temp.as_service('update admin.simulations set started_at = now()')$$, '42501', null, 'ni ne la date');
select throws_ok($$select pg_temp.as_service('delete from admin.simulations')$$, '42501', null, 'ni ne la supprime');
select throws_ok(format('select pg_temp.as_service(%L)', pg_temp.advance('done', ', report = ''{}''')),
  '23514', null, 'une simulation en attente ne finit pas sans avoir tourné');
select lives_ok(format('select pg_temp.as_service(%L)', pg_temp.advance('running')), 'elle part');
select ok((select started_at is not null and finished_at is null from admin.simulations where requested_by = '00000000-0000-4000-8000-0000000761ad'), 'datée de son départ');
select throws_ok(format('select pg_temp.as_service(%L)', pg_temp.advance('done')), '23514', null, 'finie, elle porte son rapport');
select throws_ok(format('select pg_temp.as_service(%L)', pg_temp.advance('queued')), '23514', null, 'elle ne revient pas en attente');
select lives_ok(format('select pg_temp.as_service(%L)', pg_temp.advance('done', ', report = ''{"deltas": {}}''')), 'elle finit, avec son rapport');
select ok((select finished_at >= started_at from admin.simulations where requested_by = '00000000-0000-4000-8000-0000000761ad'), 'datée de sa fin');
select lives_ok(format('select pg_temp.as_service(%L)', pg_temp.request('graine-de-la-seconde')), 'la suivante peut être demandée');
select lives_ok(format('select pg_temp.as_service(%L)', pg_temp.advance('running')) || '; ' || format('select pg_temp.as_service(%L)', pg_temp.advance('failed', ', error = ''base injoignable''')),
  'elle tourne, puis échoue, son erreur notée');
select throws_ok($$select pg_temp.as_service('update admin.simulations set state = ''running'' where state = ''failed''')$$,
  '23514', null, 'un échec ne repart pas');

-- Bornes de la demande, et une demande née ailleurs qu'en attente, même par le propriétaire.
select throws_ok(replace(format('select pg_temp.as_service(%L)', pg_temp.request()), '2, ', '31, '), '23514', null, 'au plus 30 jours');
select throws_ok($$insert into admin.simulations (requested_by, candidate, days, seed, state, started_at)
  values ('00000000-0000-4000-8000-0000000761ad', '{}', 2, 'graine-du-test-761', 'running', now())$$,
  '23001', null, 'une demande naît en attente');

select * from finish();
rollback;
