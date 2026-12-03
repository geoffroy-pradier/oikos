-- Rôles d'administration et comptes inutilisables (docs/specs/15-back-office-olympe.md, 15.3 ; ticket 1456).
-- Suite de la migration 4400 (#1110), qui écartait déjà de la garde du dernier super-administrateur un compte effacé
-- en douceur par Supabase Auth (`deleted_at`). Deux changements :
-- - un compte suspendu dans Supabase Auth (`banned_until` à venir), qui ne se connecte plus, ne compte pas non plus
--   comme super-administrateur utilisable. Aucune commande du jeu ne pose `banned_until` (les sanctions du jeu vivent
--   dans `admin.sanctions` et ne retirent pas les commandes d'administration, 15.1) : seul un exploitant suspend un
--   compte dans Supabase Auth, et aucun rôle d'Olympe ne peut donc fermer Olympe par ce moyen ;
-- - un rôle ne s'accorde plus à un compte effacé en douceur, qui n'en ferait rien : refus `roles_account_exists`,
--   comme un compte inconnu (`game.auth_user_exists` le tient pour absent). Son rôle se retire toujours.
--
-- Rejouable (`create or replace`, droits reposés). Même signature, mêmes noms de contrainte : le code précédent
-- l'appelle et traduit ces refus comme avant (`ACCOUNT_NOT_FOUND`, `LAST_SUPER_ADMIN`). Le reste de la fonction est
-- celui de la migration 4400.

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
  -- Un rôle se retire à tout compte présent, effacé ou non ; il ne s'accorde qu'à un compte qui n'est pas effacé.
  if not exists (select 1 from auth.users u
                 where u.id = target and (new_role is null or u.deleted_at is null)) then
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
  -- Sans super-administrateur utilisable, plus personne ne pourrait gérer les rôles sans passer par la base. Ne
  -- comptent ni un compte effacé en douceur, ni un compte suspendu dans Supabase Auth jusqu'à un instant à venir
  -- (Supabase Auth le tient pour suspendu tant que `banned_until` est après l'instant présent).
  if not exists (select 1 from admin.roles r join auth.users u on u.id = r.user_id
                 where r.role = 'super_admin' and u.deleted_at is null
                   and (u.banned_until is null or u.banned_until <= pg_catalog.now())) then
    raise exception 'the last usable super administrator cannot be removed'
      using errcode = 'check_violation', constraint = 'roles_keep_one_super_admin';
  end if;
  return previous;
end;
$$;

-- Par défaut, toute fonction est exécutable par tous : seule l'API de jeu appelle celle-ci.
revoke all on function admin.set_role(uuid, uuid, text) from public, anon, authenticated, service_role;
grant execute on function admin.set_role(uuid, uuid, text) to oikos_service;
