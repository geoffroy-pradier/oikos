begin;
select plan(22);

-- Rôles d'administration face aux comptes inutilisables (#1456, 15.3) : un compte suspendu dans Supabase Auth
-- (`banned_until` après l'instant présent) ne compte pas comme super-administrateur utilisable, et un rôle ne
-- s'accorde pas à un compte effacé en douceur (`deleted_at`). Jeu d'essai isolé (la transaction est annulée à la
-- fin) ; `now()` est fixe dans la transaction, ce qui rend exacte la borne `banned_until = now()`.
delete from admin.roles;
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-00000014560a', 'alice@example.test'),
  ('00000000-0000-4000-8000-00000014560b', 'bob@example.test'),
  ('00000000-0000-4000-8000-00000014560c', 'chloe@example.test'),
  ('00000000-0000-4000-8000-00000014560d', 'dimitri@example.test');
insert into admin.roles (user_id, role) values
  ('00000000-0000-4000-8000-00000014560a', 'super_admin'),
  ('00000000-0000-4000-8000-00000014560b', 'super_admin');

-- Sous le rôle de service, comme l'API ; rend le refus (code et contrainte) ou « accepté ».
create function pg_temp.set_role(actor text, target text, new_role text) returns text language plpgsql as $$
declare
  code text;
  name text;
begin
  perform set_config('role', 'oikos_service', true);
  perform admin.set_role(('00000000-0000-4000-8000-00000014560' || actor)::uuid,
    ('00000000-0000-4000-8000-00000014560' || target)::uuid, new_role);
  perform set_config('role', 'none', true);
  return 'accepté';
exception when others then
  perform set_config('role', 'none', true);
  get stacked diagnostics code = returned_sqlstate, name = constraint_name;
  return code || ' ' || name;
end $$;
create function pg_temp.ban(target text, until timestamptz) returns void language sql as $$
  update auth.users set banned_until = until where id = ('00000000-0000-4000-8000-00000014560' || target)::uuid
$$;
create function pg_temp.restore_alice() returns void language sql as $$
  insert into admin.roles (user_id, role) values ('00000000-0000-4000-8000-00000014560a', 'super_admin')
  on conflict (user_id) do nothing
$$;
create function pg_temp.role_of(target text) returns text language sql as $$
  select coalesce((select role from admin.roles
                   where user_id = ('00000000-0000-4000-8000-00000014560' || target)::uuid), 'aucun')
$$;

-- Personne d'autre que l'API n'exécute la fonction ; la migration a reposé ses droits.
select ok(not has_function_privilege('anon', 'admin.set_role(uuid, uuid, text)', 'execute'), 'anon ne change aucun rôle');
select ok(not has_function_privilege('authenticated', 'admin.set_role(uuid, uuid, text)', 'execute'),
  'un joueur connecté ne change aucun rôle');
select ok(not has_function_privilege('service_role', 'admin.set_role(uuid, uuid, text)', 'execute'),
  'service_role ne change aucun rôle');
select ok(has_function_privilege('oikos_service', 'admin.set_role(uuid, uuid, text)', 'execute'), 'l''API le peut');

-- Compte suspendu : Bob est suspendu pour un jour.
select pg_temp.ban('b', now() + interval '1 day');
select is(pg_temp.set_role('a', 'a', null), '23514 roles_keep_one_super_admin',
  'le dernier compte utilisable ne se retire pas quand l''autre super-administrateur est suspendu');
select is(pg_temp.role_of('a') || ' ' || pg_temp.role_of('b'), 'super_admin super_admin', 'et rien n''a changé');
select is(pg_temp.set_role('a', 'c', 'observer'), 'accepté',
  'un changement qui garde un compte utilisable passe toujours');

-- Suspendu sans fin (une suspension « définitive » de Supabase Auth est une date très lointaine).
select pg_temp.ban('b', 'infinity');
select is(pg_temp.set_role('a', 'a', null), '23514 roles_keep_one_super_admin',
  'un compte suspendu sans fin ne compte pas non plus');

-- Suspension finie : à la borne (`banned_until` = maintenant), puis dans le passé, le compte compte de nouveau.
select pg_temp.ban('b', now());
select is(pg_temp.set_role('a', 'a', null), 'accepté', 'une suspension qui finit à l''instant présent ne compte plus');
select pg_temp.restore_alice();
select pg_temp.ban('b', now() - interval '1 second');
select is(pg_temp.set_role('a', 'a', null), 'accepté', 'une suspension passée ne compte plus');
select pg_temp.restore_alice();

-- Le rôle d'un compte suspendu se retire, et s'accorde : la suspension peut finir. Nommer un compte suspendu ne
-- permet pas pour autant au dernier compte utilisable de se retirer.
select pg_temp.ban('b', now() + interval '1 day');
select is(pg_temp.set_role('a', 'b', null), 'accepté', 'le rôle d''un compte suspendu se retire');
select pg_temp.ban('c', now() + interval '1 hour');
select is(pg_temp.set_role('a', 'c', 'super_admin'), 'accepté', 'un rôle s''accorde à un compte suspendu');
select is(pg_temp.set_role('a', 'a', null), '23514 roles_keep_one_super_admin',
  'mais il ne tient pas lieu de dernier super-administrateur');
-- Bob, suspendu, est retiré, puis réinscrit à la main ; Alice et Chloé seules comptent.
insert into admin.roles (user_id, role) values ('00000000-0000-4000-8000-00000014560b', 'super_admin');

-- Compte effacé : Dimitri porte encore un rôle, posé avant son effacement.
insert into admin.roles (user_id, role, granted_by)
  values ('00000000-0000-4000-8000-00000014560d', 'observer', '00000000-0000-4000-8000-00000014560a');
update auth.users set deleted_at = now() where id = '00000000-0000-4000-8000-00000014560d';
select is(pg_temp.set_role('a', 'd', 'support'), '23514 roles_account_exists',
  'un rôle ne remplace pas celui d''un compte effacé');
select is(pg_temp.role_of('d'), 'observer', 'qui garde son ancien rôle');
select is(pg_temp.set_role('a', 'd', null), 'accepté', 'le rôle d''un compte effacé se retire');
select is(pg_temp.set_role('a', 'd', 'observer'), '23514 roles_account_exists', 'un rôle ne s''accorde pas à un compte effacé');
select is(pg_temp.set_role('a', 'd', 'super_admin'), '23514 roles_account_exists', 'ni celui de super-administrateur');
select is(pg_temp.role_of('d'), 'aucun', 'aucune ligne écrite');
select is(pg_temp.set_role('a', 'd', null), 'accepté', 'retirer un rôle absent à un compte effacé reste sans effet');
select is(pg_temp.set_role('a', 'e', 'observer'), '23514 roles_account_exists', 'un compte inconnu reste refusé');

-- Chloé, suspendue, compte de nouveau à la fin de sa suspension : Alice peut alors se retirer.
select pg_temp.ban('c', null);
select is(pg_temp.set_role('a', 'a', null), 'accepté', 'à la levée de la suspension, l''autre compte compte de nouveau');

select * from finish();
rollback;
