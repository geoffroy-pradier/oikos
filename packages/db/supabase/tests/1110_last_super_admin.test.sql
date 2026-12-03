begin;
select plan(8);

-- Dernier super-administrateur (#1110, point 8) : un compte effacé en douceur par Supabase Auth (`deleted_at`, #565)
-- ne compte pas. Jeu d'essai isolé : aucun autre rôle que ceux posés ici (la transaction est annulée à la fin).
delete from admin.roles;
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-00000000011a', 'alice@example.test'),
  ('00000000-0000-4000-8000-00000000011b', 'bob@example.test'),
  ('00000000-0000-4000-8000-00000000011c', 'chloe@example.test');
insert into admin.roles (user_id, role) values
  ('00000000-0000-4000-8000-00000000011a', 'super_admin'),
  ('00000000-0000-4000-8000-00000000011b', 'super_admin');

-- Sous le rôle de service, comme l'API ; rend le refus (code et contrainte) ou « accepté ».
create function pg_temp.set_role(actor text, target text, new_role text) returns text language plpgsql as $$
declare
  code text;
  name text;
begin
  perform set_config('role', 'oikos_service', true);
  perform admin.set_role(('00000000-0000-4000-8000-00000000011' || actor)::uuid,
    ('00000000-0000-4000-8000-00000000011' || target)::uuid, new_role);
  perform set_config('role', 'none', true);
  return 'accepté';
exception when others then
  perform set_config('role', 'none', true);
  get stacked diagnostics code = returned_sqlstate, name = constraint_name;
  return code || ' ' || name;
end $$;

-- Témoin : deux comptes utilisables, l'un se retire puis est rétabli.
select is(pg_temp.set_role('a', 'a', null), 'accepté', 'deux super-administrateurs utilisables : l''un se retire');
insert into admin.roles (user_id, role) values ('00000000-0000-4000-8000-00000000011a', 'super_admin');

-- Bob est effacé en douceur : sa ligne reste, mais il ne se connecte plus.
update auth.users set deleted_at = now() where id = '00000000-0000-4000-8000-00000000011b';
select is(pg_temp.set_role('a', 'a', null), '23514 roles_keep_one_super_admin',
  'le dernier compte utilisable ne se retire pas, même si un compte effacé porte encore le rôle');
select is((select count(*) from admin.roles where role = 'super_admin'), 2::bigint, 'et rien n''a changé');
select is(pg_temp.set_role('a', 'b', null), 'accepté', 'le rôle d''un compte effacé se retire');

-- Un compte effacé ne tient pas lieu de dernier super-administrateur : on ne peut plus en nommer un (#1456).
select is(pg_temp.set_role('a', 'b', 'super_admin'), '23514 roles_account_exists',
  'un rôle ne s''accorde plus à un compte effacé');
select is(pg_temp.set_role('a', 'a', null), '23514 roles_keep_one_super_admin',
  'et le dernier compte utilisable ne se retire toujours pas');

-- Un second compte utilisable : le premier peut se retirer.
select is(pg_temp.set_role('a', 'c', 'super_admin'), 'accepté', 'un compte utilisable est nommé');
select is(pg_temp.set_role('a', 'a', null), 'accepté', 'avec un autre compte utilisable, il se retire');

select * from finish();
rollback;
