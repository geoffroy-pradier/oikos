begin;
select plan(37);

-- Escales des marchands PNJ (#744) : un monde à lui, deux cités, et une clôture du jour 100 pas encore enregistrée.
-- Les escales sont planifiées sous le rôle de service, comme par le moteur.
insert into config.versions (id, payload) values
  ('00000000-0000-7000-8000-00000000c744', '{"clock": {"dailyCloseHour": 4, "timezone": "Europe/Paris", "seasonDays": 7}}');
insert into game.worlds (id, slug, name) values
  ('01900000-0000-7000-8000-0000000744f0', 'escales', 'Escales'),
  ('01900000-0000-7000-8000-0000000744e0', 'escales-2', 'Autre');
insert into game.cities (id, world_id, slug, name) values
  ('01900000-0000-7000-8000-0000000744f1', '01900000-0000-7000-8000-0000000744f0', 'kalliste', 'Kallistè'),
  ('01900000-0000-7000-8000-0000000744e1', '01900000-0000-7000-8000-0000000744e0', 'kalliste', 'Kallistè');

create function pg_temp.as_service(statement text) returns void language plpgsql as $$
begin
  perform set_config('role', 'oikos_service', true);
  execute statement;
  perform set_config('role', 'none', true);
end $$;
create function pg_temp.svc(statement text) returns text language sql as $$
  select 'select pg_temp.as_service(' || quote_literal(statement) || ')'
$$;
-- Escale du marchand `model` planifiée au jour `planned`, du jour `start_day` (à `starts`) au surlendemain.
create function pg_temp.visit(model text, start_day integer, starts timestamptz, planned integer default 100,
  city uuid default '01900000-0000-7000-8000-0000000744f1', span interval default '2 days') returns text language sql as $$
  select pg_temp.svc(format($s$insert into game.merchant_visits (world_id, model, city_id, planned_day, start_day, end_day,
      starts_at, ends_at, seed)
    values ('01900000-0000-7000-8000-0000000744f0', %L, %L, %s, %s, %s, %L, %L, repeat('ab', 32))$s$,
    model, city, planned, start_day, start_day + 2, starts, starts + span))
$$;
create function pg_temp.offer(model text, good text, side text default 'buy', quantity bigint default 50,
  price bigint default 30, world uuid default '01900000-0000-7000-8000-0000000744f0') returns text language sql as $$
  select pg_temp.svc(format($s$insert into game.merchant_offers (world_id, visit_id, good_id, side, quantity, price_oboles)
    values (%L, (select id from game.merchant_visits where world_id = '01900000-0000-7000-8000-0000000744f0' and model = %L
      order by start_day desc limit 1), %L, %L, %s, %s)$s$,
    world, model, good, side, quantity, price))
$$;

-- Deux escales posées par le propriétaire, garde levée : l'une d'une transaction antérieure (`created_at` passé),
-- l'autre déjà commencée ; leur clôture de planification (jour 98) est contrôlée aussitôt, pour que la garde se
-- rétablisse (pas d'ALTER avec un contrôle en attente).
insert into game.daily_closes (world_id, game_day, close_at, config_version_id)
values ('01900000-0000-7000-8000-0000000744f0', 98, now() - interval '2 days', '00000000-0000-7000-8000-00000000c744');
alter table game.merchant_visits disable trigger merchant_visits_guard;
insert into game.merchant_visits (world_id, model, city_id, planned_day, start_day, end_day, starts_at, ends_at, seed,
  created_at)
values
  ('01900000-0000-7000-8000-0000000744f0', 'cretan', '01900000-0000-7000-8000-0000000744f1', 98, 102, 104,
   now() + interval '1 day', now() + interval '3 days', repeat('ab', 32), now() - interval '1 second'),
  ('01900000-0000-7000-8000-0000000744f0', 'delian', '01900000-0000-7000-8000-0000000744f1', 98, 99, 101,
   now() - interval '1 minute', now() + interval '2 days', repeat('ab', 32), now());
set constraints game.merchant_visits_played_close immediate;
alter table game.merchant_visits enable trigger merchant_visits_guard;
set constraints game.merchant_visits_played_close deferred;

-- Droits, lus dans le catalogue.
select ok((select bool_and(relrowsecurity) from pg_class
  where oid in ('game.merchant_visits'::regclass, 'game.merchant_offers'::regclass)), 'règles par ligne actives');
select is(
  (select string_agg(table_name || '.' || column_name, ' ' order by table_name, column_name)
   from information_schema.column_privileges
   where table_schema = 'game' and table_name in ('merchant_visits', 'merchant_offers') and grantee = 'oikos_service'
     and privilege_type <> 'SELECT'),
  'merchant_offers.good_id merchant_offers.price_oboles merchant_offers.quantity merchant_offers.side '
    || 'merchant_offers.visit_id merchant_offers.world_id merchant_visits.city_id merchant_visits.end_day '
    || 'merchant_visits.ends_at merchant_visits.model merchant_visits.planned_day merchant_visits.seed '
    || 'merchant_visits.start_day merchant_visits.starts_at merchant_visits.world_id',
  'le service insère sans dater, et ne modifie rien : liste figée');
select ok(not exists (select 1 from pg_roles r where has_function_privilege(r.oid, 'game.guard_merchant_visit()', 'execute')
  and r.rolname in ('anon', 'authenticated', 'oikos_service')), 'personne n''exécute la garde');
select ok(not exists (select 1 from pg_roles r, unnest(array['game.merchant_visits', 'game.merchant_offers']) t
  where r.rolname in ('anon', 'authenticated') and has_table_privilege(r.oid, t, 'select,insert,update,delete')),
  'aucun client ne lit ni n''écrit les tables');

select throws_ok($$truncate game.merchant_visits cascade$$, '23001', null, 'personne ne vide les escales');
-- Les offres, qui la suivent dans le vidage en cascade, refuseraient seules : la garde des escales est lue au catalogue.
select is((select tgtype::integer & 32 from pg_trigger where tgname = 'merchant_visits_no_truncate'
  and tgrelid = 'game.merchant_visits'::regclass), 32, 'les escales ont leur propre garde de vidage');

-- Planification, sous le rôle de service.
select lives_ok(pg_temp.visit('phoenician', 102, now() + interval '1 day'), 'la clôture planifie une escale à venir');
select lives_ok(pg_temp.offer('phoenician', 'olive_oil'), 'avec une offre d''achat');
select lives_ok(pg_temp.offer('phoenician', 'olive_oil', 'sell'), 'et le même bien dans l''autre sens');
select throws_ok(pg_temp.offer('phoenician', 'olive_oil'), '23505', null, 'une offre par bien et par sens');
select throws_ok(pg_temp.offer('phoenician', 'tin', 'lend'), '23514', null, 'un sens connu');
select throws_ok(pg_temp.offer('phoenician', 'tin', 'sell', 0), '23514', null, 'une quantité positive');
select throws_ok(pg_temp.offer('phoenician', 'tin', 'sell', 10, 0), '23514', null, 'un prix positif');
select throws_ok(pg_temp.offer('phoenician', 'tin', 'sell', 10, 30, '01900000-0000-7000-8000-0000000744e0'),
  '23503', null, 'une offre est du monde de son escale');
select throws_ok(pg_temp.visit('phoenician', 102, now() + interval '1 day'), '23505', null,
  'une escale d''un marchand par jour de début : rejouer ne planifie rien deux fois');
select throws_ok(pg_temp.visit('egyptian', 100, now() + interval '1 day'), '23514', null,
  'une escale commence après le jour qui la planifie');
select throws_ok(pg_temp.visit('egyptian', 102, now() + interval '1 day', 100, '01900000-0000-7000-8000-0000000744f1', '0 days'),
  '23514', null, 'une escale finit après avoir commencé');
select throws_ok(pg_temp.visit('Egyptian', 102, now() + interval '1 day'), '23514', null, 'un identifiant de marchand');
select throws_ok(pg_temp.visit('egyptian', 102, now() - interval '1 minute'), '23001',
  'a merchant visit is planned before it starts', 'une escale n''est jamais planifiée une fois commencée');
select throws_ok(pg_temp.visit('egyptian', 102, now() + interval '1 day', 100, '01900000-0000-7000-8000-0000000744e1'),
  '23503', null, 'dans une cité de son monde');
select throws_ok(replace(replace(pg_temp.visit('egyptian', 102, now() + interval '1 day'), 'seed)', 'seed, created_at)'),
    '32))', '32), now())'),
  '42501', null, 'le service ne date pas une escale');
select throws_ok(pg_temp.svc($$update game.merchant_offers set price_oboles = 1$$), '42501', null,
  'le service ne change pas un prix affiché');
select throws_ok($$update game.merchant_offers set price_oboles = 1$$, '23001', null, 'personne ne le change');
select throws_ok($$update game.merchant_visits set ends_at = ends_at + interval '1 day'$$, '23001', null,
  'ni ne prolonge une escale');
select throws_ok($$delete from game.merchant_visits$$, '23001', null, 'ni ne supprime une escale');
select throws_ok($$delete from game.merchant_offers$$, '23001', null, 'ni une offre');
-- Le journal des stocks référence les offres (#744, migration 110) : vidées en cascade avec lui, lu au catalogue.
select throws_ok($$truncate game.merchant_offers cascade$$, '23001', null, 'ni les offres');
select is((select tgtype::integer & 32 from pg_trigger where tgname = 'merchant_offers_no_truncate'
  and tgrelid = 'game.merchant_offers'::regclass), 32, 'les offres ont leur propre garde de vidage');
-- La garde vaut aussi pour le propriétaire : elle date et ordonne, elle ne dépend pas des droits.
select throws_ok($$insert into game.merchant_visits (world_id, model, city_id, planned_day, start_day, end_day, starts_at,
    ends_at, seed, created_at)
  values ('01900000-0000-7000-8000-0000000744f0', 'egyptian', '01900000-0000-7000-8000-0000000744f1', 100, 103, 105,
    now() + interval '2 days', now() + interval '4 days', repeat('ab', 32), now() - interval '1 second')$$,
  '23001', 'a merchant visit is planned now', 'même le propriétaire ne date pas une escale');

-- Une escale planifiée sans sa clôture : le contrôle différé la refuse à la validation. La clôture du jour 100 est
-- enregistrée dans la même instruction, annulée avec elle : seule l'escale essayée reste sans clôture (#1151). Le
-- témoin, planifié au jour 100, passe le contrôle, puis lève exprès pour ne rien laisser.
create function pg_temp.planned_by(day integer) returns text language sql as $$
  select pg_temp.visit('egyptian', 102, now() + interval '1 day', day) || $s$;
    insert into game.daily_closes (world_id, game_day, close_at, config_version_id)
    values ('01900000-0000-7000-8000-0000000744f0', 100, now(), '00000000-0000-7000-8000-00000000c744');
    set constraints game.merchant_visits_played_close immediate$s$
$$;
select throws_ok(pg_temp.planned_by(99), '23503', null, 'une escale est planifiée par une clôture jouée');
select throws_ok(pg_temp.planned_by(100) || $t$; do $d$ begin raise exception 'checked'; end $d$$t$, 'P0001', 'checked',
  'témoin : planifiée par la clôture enregistrée, la même escale passe le contrôle');
set constraints game.merchant_visits_played_close deferred;

-- Clôture du jour 100 enregistrée : plus rien ne se planifie pour elle, ni escale, ni offre d'une escale déjà là.
insert into game.daily_closes (world_id, game_day, close_at, config_version_id)
values ('01900000-0000-7000-8000-0000000744f0', 100, now(), '00000000-0000-7000-8000-00000000c744');
select throws_ok(pg_temp.visit('egyptian', 103, now() + interval '2 days'), '23001',
  'a merchant visit is planned before its close is recorded', 'une clôture enregistrée ne planifie plus d''escale');
select throws_ok(pg_temp.offer('phoenician', 'tin', 'sell'), '23001',
  'a merchant visit is planned before its close is recorded', 'ni d''offre');

-- Une offre ajoutée dans une autre transaction que son escale, ou après son début : refusée.
select throws_ok(pg_temp.offer('cretan', 'tin', 'sell'), '23001', 'a merchant offer is planned with its visit',
  'une offre naît avec son escale');
select throws_ok(pg_temp.offer('delian', 'tin', 'sell'), '23001', 'a merchant visit is planned before it starts',
  'ni une fois l''escale commencée');
select throws_ok(replace(replace(pg_temp.offer('phoenician', 'wine'), 'price_oboles)', 'price_oboles, created_at)'),
    '30)', '30, now())'), '42501', null, 'le service ne date pas une offre');
select throws_ok($$insert into game.merchant_offers (world_id, visit_id, good_id, side, quantity, price_oboles, created_at)
  select world_id, id, 'wine', 'buy', 5, 30, now() - interval '1 second' from game.merchant_visits
  where world_id = '01900000-0000-7000-8000-0000000744f0' and model = 'phoenician'$$,
  '23001', 'a merchant offer is planned with its visit', 'même le propriétaire ne date pas une offre');

select * from finish();
rollback;
