begin;
select plan(24);

-- Gardes de la discussion et de la modération qu'aucun test ne faisait échouer (ticket 1102, relecture Fable D9).
-- Le service n'a pas le droit d'écrire ces colonnes : chaque garde est donc éprouvée au nom du propriétaire, qu'elle
-- arrête de même. Jeu d'essai : Alice (aa, maison a1) et Bob (ab, b1), de Kallistè ; Chloé (ac), sans maison ;
-- Dion (ad), auteur des sanctions ; Eudore (ae), qui valide ; Phédon (af), qui tranche ; Hélène (ag), qui fonde.
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000011020aa', 'guards-alice@example.test'),
  ('00000000-0000-4000-8000-0000011020ab', 'guards-bob@example.test'),
  ('00000000-0000-4000-8000-0000011020ac', 'guards-chloe@example.test'),
  ('00000000-0000-4000-8000-0000011020ad', 'guards-dion@example.test'),
  ('00000000-0000-4000-8000-0000011020ae', 'guards-eudore@example.test'),
  ('00000000-0000-4000-8000-0000011020af', 'guards-phedon@example.test'),
  ('00000000-0000-4000-8000-0000011020a0', 'guards-helene@example.test');
insert into game.houses (id, world_id, user_id, name, blazon) values
  ('00000000-0000-7000-8000-0000011020a1', '01900000-0000-7000-8000-000000000001', '00000000-0000-4000-8000-0000011020aa', 'Alcméonides', '{}'),
  ('00000000-0000-7000-8000-0000011020b1', '01900000-0000-7000-8000-000000000001', '00000000-0000-4000-8000-0000011020ab', 'Philaïdes', '{}');
insert into game.citizenships (house_id, city_id) values
  ('00000000-0000-7000-8000-0000011020a1', '01900000-0000-7000-8000-000000000101'),
  ('00000000-0000-7000-8000-0000011020b1', '01900000-0000-7000-8000-000000000101');
insert into game.messages (id, channel_id, house_id, body)
select '00000000-0000-7000-8000-0000011020f1', id, '00000000-0000-7000-8000-0000011020b1', 'De Bob'
from game.channels where city_id = '01900000-0000-7000-8000-000000000101';
insert into game.reports (id, message_id, reported_house_id, house_id, reason) values
  ('00000000-0000-7000-8000-0000011020e1', '00000000-0000-7000-8000-0000011020f1', '00000000-0000-7000-8000-0000011020b1', '00000000-0000-7000-8000-0000011020a1', 'spam');
insert into admin.sanctions (user_id, kind, ends_at, reason, author_id, validated_by) values
  ('00000000-0000-4000-8000-0000011020aa', 'silence', now() + interval '1 day', 'Immuable', '00000000-0000-4000-8000-0000011020ad', null),
  ('00000000-0000-4000-8000-0000011020aa', 'silence', now() + interval '1 day', 'Levee', '00000000-0000-4000-8000-0000011020ad', null),
  ('00000000-0000-4000-8000-0000011020aa', 'suspension', now() + interval '1 day', 'Appel', '00000000-0000-4000-8000-0000011020ad', null),
  ('00000000-0000-4000-8000-0000011020ab', 'ban', null, 'Ban-valide', '00000000-0000-4000-8000-0000011020ad', '00000000-0000-4000-8000-0000011020ae'),
  ('00000000-0000-4000-8000-0000011020ac', 'ban', null, 'Ban-propose', '00000000-0000-4000-8000-0000011020ad', null);

-- Instruction exécutée, sous le rôle donné, et son résultat ; les assertions restent au propriétaire.
create function pg_temp.run(statement text, role text default 'none') returns text language plpgsql as $$
declare
  result text;
begin
  perform set_config('role', role, true);
  execute statement into result;
  perform set_config('role', 'none', true);
  return result;
end $$;

-- Sanctions : ce que la garde n'admet pas avec un changement admis, et les instants qu'elle pose elle-même.
select throws_ok($$update admin.sanctions set appeal_body = 'Je conteste.', reason = 'Autre' where reason = 'Immuable'$$,
  '23001', 'a sanction only changes by appeal, confirmation, decision or lift', 'un appel ne réécrit pas le motif');
select throws_ok($$update admin.sanctions set user_id = '00000000-0000-4000-8000-0000011020ab',
  lifted_by = '00000000-0000-4000-8000-0000011020ad' where reason = 'Immuable'$$,
  '23001', 'a sanction only changes by appeal, confirmation, decision or lift', 'une levée ne change pas de compte');
select throws_ok($$update admin.sanctions set starts_at = now() - interval '2 days',
  lifted_by = '00000000-0000-4000-8000-0000011020ad' where reason = 'Immuable'$$,
  '23001', 'a sanction only changes by appeal, confirmation, decision or lift', 'une levée ne réécrit pas le début');
select throws_ok($$update admin.sanctions set starts_at = now() - interval '2 days',
  lift_proposed_by = '00000000-0000-4000-8000-0000011020ae' where reason = 'Ban-valide'$$,
  '23001', 'a sanction only changes by appeal, confirmation, decision or lift', 'ni une proposition de levée');
select is((select count(*) from admin.sanctions where reason = 'Immuable' and appeal_body is null and lifted_at is null
  and starts_at = now()), 1::bigint, 'la sanction est restée telle quelle');
select is(pg_temp.run($$update admin.sanctions set lifted_by = '00000000-0000-4000-8000-0000011020ad', lifted_at = '2000-01-01',
    ends_at = '2000-01-01' where reason = 'Levee' returning (lifted_at = now() and ends_at = now())::text$$), 'true',
  'une levée est datée de maintenant, quoi qu''en dise l''appelant');
select is(pg_temp.run($$update admin.sanctions set appeal_body = 'Je conteste.', appealed_at = '2000-01-01' where reason = 'Appel'
    returning (appealed_at = now())::text$$), 'true', 'un appel aussi');
select is(pg_temp.run($$update admin.sanctions set appeal_decision = 'rejected', appeal_decided_by = '00000000-0000-4000-8000-0000011020af',
    appeal_decided_at = '2000-01-01' where reason = 'Appel' returning (appeal_decided_at = now())::text$$), 'true',
  'une décision aussi');
select is(pg_temp.run($$update admin.sanctions set lift_proposed_by = '00000000-0000-4000-8000-0000011020ae', lift_proposed_at = '2000-01-01'
    where reason = 'Ban-valide' returning (lift_proposed_at = now())::text$$), 'true', 'une proposition de levée aussi');
select is(pg_temp.run($$update admin.sanctions set validated_by = '00000000-0000-4000-8000-0000011020ae', starts_at = '2000-01-01'
    where reason = 'Ban-propose' returning (starts_at = now())::text$$), 'true', 'et la validation, qui fait commencer l''exclusion');

-- Messages, canaux et membres : nés maintenant, visibles, et immuables.
select throws_ok($$insert into game.messages (channel_id, house_id, body, hidden_at)
  select id, '00000000-0000-7000-8000-0000011020a1', 'Né masqué', now() from game.channels
  where city_id = '01900000-0000-7000-8000-000000000101'$$,
  '23001', 'a message is posted now, visible', 'un message ne naît pas masqué');
select throws_ok($$insert into game.channels (world_id, house_low, house_high, created_at) values
  ('01900000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-0000011020a1', '00000000-0000-7000-8000-0000011020b1',
   now() - interval '1 day')$$, '23001', 'a channel is opened now', 'un canal ne s''antidate pas');
insert into game.channels (id, world_id, house_low, house_high) values ('00000000-0000-7000-8000-0000011020c1',
  '01900000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-0000011020a1', '00000000-0000-7000-8000-0000011020b1');
select throws_ok($$update game.channel_members set joined_at = joined_at
  where channel_id = '00000000-0000-7000-8000-0000011020c1'$$, '23001', 'a channel member is immutable',
  'un membre ne se modifie pas');
delete from game.channel_members where channel_id = '00000000-0000-7000-8000-0000011020c1'
  and house_id = '00000000-0000-7000-8000-0000011020b1';
select throws_ok($$insert into game.channel_members (channel_id, house_id, joined_at) values
  ('00000000-0000-7000-8000-0000011020c1', '00000000-0000-7000-8000-0000011020b1', now() - interval '1 day')$$,
  '23001', 'a channel member joins now', 'un membre n''entre pas antidaté, même l''une des deux maisons');

-- Signalements : nés maintenant et ouverts ; leur traitement est daté par la base.
-- Le signalement d'Alice retiré (au nom du propriétaire), elle peut signaler de nouveau ce message.
delete from game.reports where id = '00000000-0000-7000-8000-0000011020e1';
select throws_ok($$insert into game.reports (message_id, reported_house_id, house_id, reason, created_at) values
  ('00000000-0000-7000-8000-0000011020f1', '00000000-0000-7000-8000-0000011020b1', '00000000-0000-7000-8000-0000011020a1',
   'hate', now() - interval '1 day')$$, '23001', 'a report is filed now, open', 'un signalement ne s''antidate pas');
select throws_ok($$insert into game.reports (message_id, reported_house_id, house_id, reason, resolved_by) values
  ('00000000-0000-7000-8000-0000011020f1', '00000000-0000-7000-8000-0000011020b1', '00000000-0000-7000-8000-0000011020a1',
   'hate', '00000000-0000-4000-8000-0000011020ad')$$, '23001', 'a report is filed now, open', 'ni ne naît traité');
insert into game.reports (id, message_id, reported_house_id, house_id, reason) values
  ('00000000-0000-7000-8000-0000011020e2', '00000000-0000-7000-8000-0000011020f1', '00000000-0000-7000-8000-0000011020b1', '00000000-0000-7000-8000-0000011020a1', 'spam');
select is(pg_temp.run($$update game.reports set state = 'dismissed', resolved_by = '00000000-0000-4000-8000-0000011020ad',
    resolved_at = '2000-01-01' where id = '00000000-0000-7000-8000-0000011020e2' returning (resolved_at = now())::text$$),
  'true', 'un traitement est daté de maintenant, quoi qu''en dise l''appelant');

-- Règles par ligne des sanctions : sans règle pour lui, un joueur n'y lit ni n'écrit rien, même si un droit lui était
-- accordé par erreur (accordé ici, annulé avec la transaction).
select ok((select relrowsecurity from pg_class where oid = 'admin.sanctions'::regclass), 'règles par ligne actives sur admin.sanctions');
grant usage on schema admin to authenticated;
grant select, insert on admin.sanctions to authenticated;
set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-0000011020aa", "role": "authenticated"}';
select is((select count(*) from admin.sanctions), 0::bigint, 'Alice ne lit aucune sanction, ni les siennes ni celles de Bob');
select throws_ok($$insert into admin.sanctions (id, user_id, kind, ends_at, reason, author_id) values
  ('00000000-0000-7000-8000-0000011020d1', '00000000-0000-4000-8000-0000011020ab', 'warning', now() + interval '1 day', 'Forgé', '00000000-0000-4000-8000-0000011020aa')$$,
  '42501', 'new row violates row-level security policy for table "sanctions"', 'ni n''en écrit une contre Bob');
reset role;
select is((select count(*) from admin.sanctions where reason = 'Forgé'), 0::bigint, 'rien n''a été écrit');
select is(pg_temp.run($$select count(*) from admin.sanctions where author_id = '00000000-0000-4000-8000-0000011020ad'$$,
  'oikos_service'), '5', 'le service, lui, les lit toutes');

-- Une maison par compte : la fondation prend le verrou consultatif du compte, que la fondation simultanée d'une
-- autre maison du même compte attend (pgTAP 461 et 462 pour les autres niveaux d'isolement).
insert into game.houses (world_id, user_id, name, blazon) values
  ('01900000-0000-7000-8000-000000000001', '00000000-0000-4000-8000-0000011020a0', 'Géphyréens', '{}');
select ok(exists (select 1 from pg_locks l
  where l.locktype = 'advisory' and l.pid = pg_backend_pid() and l.granted and l.objsubid = 1
    and ((l.classid::bigint << 32) | l.objid::bigint)
        = pg_catalog.hashtextextended('game.houses_one_per_account:00000000-0000-4000-8000-0000011020a0', 0)),
  'la fondation tient le verrou du compte jusqu''à la fin de sa transaction');
select ok(not exists (select 1 from pg_locks l
  where l.locktype = 'advisory' and l.pid = pg_backend_pid() and l.objsubid = 1
    and ((l.classid::bigint << 32) | l.objid::bigint)
        = pg_catalog.hashtextextended('game.houses_one_per_account:00000000-0000-4000-8000-0000011020ac', 0)),
  'et celui de ce compte seul : Chloé, sans maison, n''est pas verrouillée');

select * from finish();
rollback;
