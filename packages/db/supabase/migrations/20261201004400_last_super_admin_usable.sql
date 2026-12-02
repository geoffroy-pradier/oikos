-- Dernier super-administrateur : seul compte un compte utilisable (docs/specs/15-back-office-olympe.md, 15.3 ;
-- ticket 1110, relecture Fable D2, point 8).
-- La garde de `admin.set_role` (migration 28) comptait les lignes de `admin.roles` : un compte effacé en douceur par
-- Supabase Auth (`deleted_at`, #565), qui ne se connecte plus, comptait encore comme super-administrateur, et le
-- dernier compte utilisable pouvait se retirer. Désormais, après le changement, il doit rester un super-administrateur
-- dont le compte n'est pas effacé, comme le tient `game.auth_user_exists` (migration 20261118000460).
--
-- Rejouable (`create or replace`, droits reposés). Même signature, mêmes noms de contrainte : le code précédent
-- l'appelle et en traduit les refus comme avant ; seul un retrait qui laisserait Olympe sans compte utilisable est
-- refusé de plus. Le reste de la fonction est celui de la migration 28.

create or replace function admin.set_role(actor uuid, target uuid, new_role text) returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  previous text;
begin
  -- Un seul changement de rôle à la fois : les contrôles ci-dessous voient les changements déjà validés.
  -- (Suppose le niveau READ COMMITTED, celui des commandes : chaque instruction relit l'état validé.)
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('admin.roles'));
  -- Relu sous le verrou : un super-administrateur retiré à l'instant ne change plus rien.
  if not exists (select 1 from admin.roles where user_id = actor and role = 'super_admin') then
    raise exception 'only a super administrator changes roles'
      using errcode = 'check_violation', constraint = 'roles_changed_by_super_admin';
  end if;
  if not exists (select 1 from auth.users where id = target) then
    raise exception 'unknown account' using errcode = 'check_violation', constraint = 'roles_account_exists';
  end if;
  select role into previous from admin.roles where user_id = target;
  if new_role is null then
    delete from admin.roles where user_id = target;
  else
    insert into admin.roles (user_id, role, granted_by) values (target, new_role, actor)
    on conflict (user_id) do update
      set role = excluded.role, granted_by = excluded.granted_by, granted_at = pg_catalog.now();
  end if;
  -- Sans super-administrateur utilisable, plus personne ne pourrait gérer les rôles sans passer par la base. Un
  -- compte effacé en douceur ne compte pas.
  if not exists (select 1 from admin.roles r join auth.users u on u.id = r.user_id
                 where r.role = 'super_admin' and u.deleted_at is null) then
    raise exception 'the last usable super administrator cannot be removed'
      using errcode = 'check_violation', constraint = 'roles_keep_one_super_admin';
  end if;
  return previous;
end;
$$;

-- Par défaut, toute fonction est exécutable par tous : seule l'API de jeu appelle celle-ci.
revoke all on function admin.set_role(uuid, uuid, text) from public, anon, authenticated, service_role;
grant execute on function admin.set_role(uuid, uuid, text) to oikos_service;
