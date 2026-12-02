begin;
select plan(7);

-- Appel d'une exclusion et historique de la modération (ticket 1102). Jeu d'essai : Alice (aa), joueuse ; Dion (ad),
-- qui propose l'exclusion ; Eudore (ae), qui la valide ; Phédon (af), qui tranche l'appel. Une seule transaction :
-- `now()` y est un même instant.
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000001102aa', 'appeal-confirmed-alice@example.test'),
  ('00000000-0000-4000-8000-0000001102ad', 'appeal-confirmed-dion@example.test'),
  ('00000000-0000-4000-8000-0000001102ae', 'appeal-confirmed-eudore@example.test'),
  ('00000000-0000-4000-8000-0000001102af', 'appeal-confirmed-phedon@example.test');
insert into admin.sanctions (user_id, kind, reason, author_id) values
  ('00000000-0000-4000-8000-0000001102aa', 'ban', 'Ban-1102', '00000000-0000-4000-8000-0000001102ad');

create function pg_temp.as_service(statement text) returns text language plpgsql as $$
declare
  result text;
begin
  perform set_config('role', 'oikos_service', true);
  execute statement into result;
  perform set_config('role', 'none', true);
  return result;
end $$;

select ok(not exists (select 1 from pg_roles r
  where has_function_privilege(r.oid, 'admin.guard_sanction_appeal()', 'execute')
    and r.rolname in ('anon', 'authenticated', 'oikos_service', 'service_role')),
  'la garde ne s''exécute qu''en déclencheur');

-- Historique en ajout seul (15.1, #1102) : ni le service ni un joueur ne suppriment ni ne vident ces tables.
select is((select count(*) from unnest(array['admin.sanctions', 'game.reports', 'game.channels', 'game.channel_members']) t,
    unnest(array['oikos_service', 'authenticated', 'anon']) r, unnest(array['delete', 'truncate']) p
  where has_table_privilege(r, t, p)), 0::bigint, 'sanctions, signalements, canaux et membres : ni suppression ni vidage');

-- Une exclusion proposée n'est ni annoncée ni appliquée : elle ne s'appelle pas, ni sous le service ni par le
-- propriétaire, et l'appel accueilli ne peut donc précéder sa validation.
select throws_ok($$select pg_temp.as_service($s$update admin.sanctions set appeal_body = 'Je conteste.' where reason = 'Ban-1102'$s$)$$,
  '23514', 'an exclusion is appealed once confirmed', 'l''appel d''une exclusion à valider est refusé au service');
select throws_ok($$update admin.sanctions set appeal_body = 'Je conteste.' where reason = 'Ban-1102'$$,
  '23514', 'an exclusion is appealed once confirmed', 'et au propriétaire');
select is(pg_temp.as_service($$update admin.sanctions set validated_by = '00000000-0000-4000-8000-0000001102ae'
  where reason = 'Ban-1102' returning (appeal_body is null and appeal_decision is null)::text$$), 'true',
  'validée, l''exclusion n''a ni appel ni décision');

-- Validée, elle s'appelle, et l'appel accueilli la lève.
select is(pg_temp.as_service($$update admin.sanctions set appeal_body = 'Je conteste.' where reason = 'Ban-1102'
  returning (appealed_at = now())::text$$), 'true', 'validée, elle s''appelle');
select is(pg_temp.as_service($$update admin.sanctions set appeal_decision = 'granted',
  appeal_decided_by = '00000000-0000-4000-8000-0000001102af', lifted_by = '00000000-0000-4000-8000-0000001102af'
  where reason = 'Ban-1102' returning (lifted_at = now() and ends_at = now())::text$$), 'true',
  'l''appel accueilli la lève');

select * from finish();
rollback;
