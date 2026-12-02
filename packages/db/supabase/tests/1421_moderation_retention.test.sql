begin;
select plan(16);

-- Effacement d'un compte et historique de modération (#1421, ADR 0002 « Historique de modération »).
-- Ce test fige l'état actuel : toutes les clés de l'historique vers `auth.users` sont sans action en suppression
-- (`no action`), si bien qu'une suppression dure d'un compte qui y figure est refusée. Ce n'est pas le chemin
-- d'effacement : l'ADR 0002 efface un compte par dissociation dans Auth (effacement en douceur), qui laisse les
-- lignes en place. Aucun changement de clé n'est donc nécessaire, et aucune migration n'est écrite.
-- Jeu d'essai : Alice (a1), sans maison, est sanctionnée, Dion (a2) auteur, Eudore (a3) valide, Hélène (a4) lève et tranche l'appel,
-- Marc (a5) propose la levée, Nina (a6) traite le signalement ; Bob (b1) et Dora (b2), qui ont une maison, signalent et sont signalés ; Chloé (c1) n'a rien à voir avec eux.
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000014210a1', 'retention-alice@example.test'),
  ('00000000-0000-4000-8000-0000014210a2', 'retention-dion@example.test'),
  ('00000000-0000-4000-8000-0000014210a3', 'retention-eudore@example.test'),
  ('00000000-0000-4000-8000-0000014210a4', 'retention-helene@example.test'),
  ('00000000-0000-4000-8000-0000014210a5', 'retention-marc@example.test'),
  ('00000000-0000-4000-8000-0000014210a6', 'retention-nina@example.test'),
  ('00000000-0000-4000-8000-0000014210b1', 'retention-bob@example.test'),
  ('00000000-0000-4000-8000-0000014210b2', 'retention-dora@example.test'),
  ('00000000-0000-4000-8000-0000014210c1', 'retention-chloe@example.test');
insert into game.houses (id, world_id, user_id, name, blazon) values
  ('00000000-0000-7000-8000-0000014210e1', '01900000-0000-7000-8000-000000000001', '00000000-0000-4000-8000-0000014210b2', 'Alcméonides', '{}'),
  ('00000000-0000-7000-8000-0000014210e2', '01900000-0000-7000-8000-000000000001', '00000000-0000-4000-8000-0000014210b1', 'Philaïdes', '{}');
insert into game.citizenships (house_id, city_id) values
  ('00000000-0000-7000-8000-0000014210e1', '01900000-0000-7000-8000-000000000101'),
  ('00000000-0000-7000-8000-0000014210e2', '01900000-0000-7000-8000-000000000101');
insert into game.messages (id, channel_id, house_id, body)
select '00000000-0000-7000-8000-0000014210f1', id, '00000000-0000-7000-8000-0000014210e2', 'De Bob'
from game.channels where city_id = '01900000-0000-7000-8000-000000000101';
insert into game.reports (id, message_id, reported_house_id, house_id, reason) values
  ('00000000-0000-7000-8000-0000014210d1', '00000000-0000-7000-8000-0000014210f1', '00000000-0000-7000-8000-0000014210e2', '00000000-0000-7000-8000-0000014210e1', 'spam');
-- Une exclusion validée, puis proposée à la levée, levée et appelée : tous les comptes d'une ligne sont nommés. Les
-- gardes ne laissent pas écrire ces colonnes hors des commandes : la mise en place les passe (rôle de réplique), et
-- les contraintes de table, elles, restent en vigueur.
insert into admin.sanctions (id, user_id, kind, reason, author_id, validated_by) values
  ('00000000-0000-7000-8000-0000014210c0', '00000000-0000-4000-8000-0000014210a1', 'ban', 'Exclusion',
   '00000000-0000-4000-8000-0000014210a2', '00000000-0000-4000-8000-0000014210a3');
set local session_replication_role = replica;
update admin.sanctions set appeal_body = 'Appel', appealed_at = now(), appeal_decision = 'granted',
  appeal_decided_by = '00000000-0000-4000-8000-0000014210a4', appeal_decided_at = now(),
  lifted_at = now(), ends_at = now(), lifted_by = '00000000-0000-4000-8000-0000014210a4',
  lift_proposed_by = '00000000-0000-4000-8000-0000014210a5', lift_proposed_at = now()
where id = '00000000-0000-7000-8000-0000014210c0';
update game.reports set state = 'upheld', resolved_at = now(), resolved_by = '00000000-0000-4000-8000-0000014210a6'
where id = '00000000-0000-7000-8000-0000014210d1';
set local session_replication_role = origin;

-- Les clés : sept colonnes de l'historique et deux de la table des rôles, toutes sans action en suppression.
select is((select string_agg(conrelid::regclass || '.' || a.attname || ':' || confdeltype::text, ' ' order by conrelid::regclass::text, a.attname)
           from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any(c.conkey)
           where c.contype = 'f' and c.confrelid = 'auth.users'::regclass
             and c.conrelid in ('admin.sanctions'::regclass, 'game.reports'::regclass, 'admin.roles'::regclass)),
  'admin.roles.granted_by:a admin.roles.user_id:a admin.sanctions.appeal_decided_by:a admin.sanctions.author_id:a '
  'admin.sanctions.lift_proposed_by:a admin.sanctions.lifted_by:a admin.sanctions.user_id:a '
  'admin.sanctions.validated_by:a game.reports.resolved_by:a',
  'aucune clé de l''historique vers auth.users ne cascade ni ne se vide : toutes sont sans action');

create function pg_temp.blocked_by(id text) returns text language plpgsql as $$
declare c text;
begin
  begin
    delete from auth.users where auth.users.id = blocked_by.id::uuid;
    return 'supprimé';
  exception when foreign_key_violation then
    get stacked diagnostics c = constraint_name;
    return c;
  end;
end $$;

-- Suppression dure : refusée pour chacun des comptes que l'historique nomme, par la clé de sa colonne.
select is(pg_temp.blocked_by('00000000-0000-4000-8000-0000014210a1'), 'sanctions_user_id_fkey',
  'la suppression du compte sanctionné est refusée');
select is(pg_temp.blocked_by('00000000-0000-4000-8000-0000014210a2'), 'sanctions_author_id_fkey',
  'celle de l''auteur d''une sanction est refusée (author_id)');
select is(pg_temp.blocked_by('00000000-0000-4000-8000-0000014210a3'), 'sanctions_validated_by_fkey',
  'celle du validateur est refusée (validated_by)');
select ok(pg_temp.blocked_by('00000000-0000-4000-8000-0000014210a4') in ('sanctions_lifted_by_fkey', 'sanctions_appeal_decided_by_fkey'),
  'celle de la personne qui lève ou tranche l''appel est refusée (lifted_by, appeal_decided_by)');
select is(pg_temp.blocked_by('00000000-0000-4000-8000-0000014210a5'), 'sanctions_lift_proposed_by_fkey',
  'celle de la personne qui propose la levée est refusée (lift_proposed_by)');
select is(pg_temp.blocked_by('00000000-0000-4000-8000-0000014210a6'), 'reports_resolved_by_fkey',
  'celle de la personne qui traite un signalement est refusée (reports.resolved_by)');
select is(pg_temp.blocked_by('00000000-0000-4000-8000-0000014210b1'), 'houses_user_id_fkey',
  'celle d''un joueur qui a une maison l''est aussi, par houses.user_id : la clé de la modération n''y change rien');
-- Un compte que l'historique ne nomme pas, sans maison, se supprime : seules les lignes nommées bloquent.
select lives_ok($$delete from auth.users where id = '00000000-0000-4000-8000-0000014210c1'$$,
  'un compte qu''aucune ligne ne nomme se supprime');

-- Effacement en douceur (chemin de l'ADR 0002) : le compte n'existe plus pour le jeu, les lignes restent à l'identique.
create temp table before_rows as select * from admin.sanctions;
create temp table before_reports as select * from game.reports;
update auth.users set deleted_at = now()
where id in ('00000000-0000-4000-8000-0000014210a1', '00000000-0000-4000-8000-0000014210a2',
             '00000000-0000-4000-8000-0000014210a3', '00000000-0000-4000-8000-0000014210a4',
             '00000000-0000-4000-8000-0000014210a5', '00000000-0000-4000-8000-0000014210a6');
select ok(not game.auth_user_exists('00000000-0000-4000-8000-0000014210a1'), 'le compte sanctionné, effacé en douceur, n''existe plus');
select ok(not game.auth_user_exists('00000000-0000-4000-8000-0000014210a4'), 'celui qui a levé la sanction non plus');
select is((select count(*) from admin.sanctions), 1::bigint, 'la sanction reste après l''effacement des six comptes');
select ok(not exists (select 1 from admin.sanctions s join before_rows b using (id) where s is distinct from b),
  'elle est inchangée, identifiants de comptes compris');
select ok(not exists (select 1 from game.reports r join before_reports b using (id) where r is distinct from b),
  'le signalement aussi, avec son traitant');
select is((select count(*) from auth.users where id = '00000000-0000-4000-8000-0000014210a1'), 1::bigint,
  'la ligne d''Auth reste : l''identifiant des journaux ne pointe pas dans le vide');
-- Le pseudonymat vient d'Auth, pas des journaux : ceux-ci ne portent que l'identifiant, jamais l'adresse.
select ok(not exists (select 1 from information_schema.columns
  where table_schema = 'admin' and table_name = 'sanctions' and column_name ~ 'email|mail'),
  'la sanction ne porte aucune adresse, seulement des identifiants de comptes');

select * from finish();
rollback;
