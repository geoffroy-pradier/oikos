begin;
select plan(22);

-- Règlement des décrets de conflit et fin des conflits (6.3, 6.5 ; #741). La charge d'Alice, archonte de Kallistè (101),
-- sert à tous les décrets, posés garde levée. Kallistè déclare un embargo à Eurymedon (103) et un blocus à Halos (104), sans ligue.
insert into auth.users (id, email) values ('00000000-0000-4000-8000-0000007411aa', 'conflict-decrees@example.test');
insert into game.houses (id, world_id, user_id, name, blazon) values ('00000000-0000-7000-8000-0000007411a1',
  '01900000-0000-7000-8000-000000000001', '00000000-0000-4000-8000-0000007411aa', 'Alcméonides', '{}');
insert into config.versions (id, payload) values ('00000000-0000-7000-8000-0000007411c1', '{}');
alter table game.elections disable trigger elections_guard;
alter table game.offices disable trigger offices_guard;
insert into game.elections (id, world_id, city_id, office, candidacy_opens_at, voting_opens_at, voting_closes_at, term_ends_at, tallied_at)
values ('00000000-0000-7000-8000-00000074110a', '01900000-0000-7000-8000-000000000001', '01900000-0000-7000-8000-000000000101', 'archon',
  now() - interval '8 days', now() - interval '4 days', now() - interval '1 day', now() + interval '27 days', now());
insert into game.offices (id, world_id, city_id, office, house_id, election_id, starts_at, ends_at)
select id, world_id, city_id, office, '00000000-0000-7000-8000-0000007411a1', id, voting_closes_at, term_ends_at
from game.elections where id = '00000000-0000-7000-8000-00000074110a';
alter table game.elections enable trigger elections_guard;
alter table game.offices enable trigger offices_guard;

create function pg_temp.as_service(statement text) returns void language plpgsql as $$
begin
  perform set_config('role', 'oikos_service', true);
  execute statement;
  perform set_config('role', 'none', true);
end $$;
create function pg_temp.svc(statement text) returns text language sql as $$
  select format('select pg_temp.as_service(%L)', statement)
$$;
create function pg_temp.d(key text) returns uuid language sql as $$ select md5('decree-7411-' || key)::uuid $$;
create function pg_temp.c(key text) returns uuid language sql as $$ select ('01900000-0000-7000-8000-000000000' || key)::uuid $$;
create function pg_temp.conflict(key text) returns uuid language sql as $$
  select id from game.conflicts where declaration_decree_id = pg_temp.d(key)
$$;
-- Décret de la cité, adopté ou déjà appliqué il y a une heure, posé garde levée.
create function pg_temp.decree(key text, city text, model text, params jsonb, status text default 'adopted') returns void
language plpgsql as $$
begin
  alter table game.decrees disable trigger decrees_guard;
  insert into game.decrees (id, world_id, city_id, model, params, office_id, proposed_by, proposed_at, voting_closes_at,
    quorum_bps, status, tallied_at, electorate, votes_for, votes_against, applied_at)
  values (pg_temp.d(key), '01900000-0000-7000-8000-000000000001', pg_temp.c(city), model, params,
    '00000000-0000-7000-8000-00000074110a', '00000000-0000-7000-8000-0000007411a1', now() - interval '6 days',
    now() - interval '4 days', 0, status, now() - interval '4 days', 0, 0, 0,
    case status when 'applied' then now() - interval '1 hour' end);
  alter table game.decrees enable trigger decrees_guard;
end $$;
create function pg_temp.declare(key text, kind text, target text) returns void language plpgsql as $$
begin
  perform pg_temp.decree(key, '101', 'conflict_declare', jsonb_build_object('kind', kind, 'targetCityId', pg_temp.c(target)));
  perform pg_temp.as_service(format('insert into game.conflicts (world_id, kind, declaration_decree_id, declaring_city_id, '
    'target_city_id, effect_bps, start_day, end_day) values (%L, %L, %L, %L, %L, 0, 100, 107)',
    '01900000-0000-7000-8000-000000000001', kind, pg_temp.d(key), pg_temp.c('101'), pg_temp.c(target)));
end $$;
create function pg_temp.settle(key text, status text, settled_day integer default null) returns text language sql as $$
  select pg_temp.svc(format('update game.decrees set status = %L, applied_at = case when %L = ''applied'' then now() end, '
    'settled_day = %L where id = %L', status, status, settled_day, pg_temp.d(key)))
$$;
create function pg_temp.peace(key text, city text, conflict text) returns void language sql as $$
  select pg_temp.decree(key, city, 'conflict_peace', jsonb_build_object('conflictId', upper(pg_temp.conflict(conflict)::text)))
$$;
create function pg_temp.finish(key text, outcome text, day integer, peace text default null) returns text language sql as $$
  select pg_temp.svc(format('update game.conflicts set ended_at = now(), ended_day = %s, outcome = %L, peace_decree_id = %L '
    'where id = %L', day, outcome, pg_temp.d(peace), pg_temp.conflict(key)))
$$;

select is(
  (select string_agg(column_name, ' ' order by column_name) from information_schema.column_privileges
   where table_schema = 'game' and table_name = 'conflicts' and grantee = 'oikos_service' and privilege_type = 'UPDATE'),
  'ended_at ended_day outcome peace_decree_id', 'le service ne modifie que la fin d''un conflit : liste figée');

-- Déclaration : appliquée avec son conflit, caduque sans.
select pg_temp.declare('e1', 'embargo', '103');
select pg_temp.declare('b1', 'blockade', '104');
select pg_temp.decree('e2', '101', 'conflict_declare', '{"kind": "embargo", "targetCityId": "01900000-0000-7000-8000-000000000105"}');
select throws_ok(pg_temp.settle('e2', 'applied'), '23001', 'a conflict decree is applied with its effect, and lapses without one',
  'une déclaration sans conflit n''est pas appliquée');
select lives_ok(pg_temp.settle('e2', 'lapsed'), 'elle devient caduque');
select throws_ok(pg_temp.settle('e1', 'lapsed'), '23001', 'a conflict decree is applied with its effect, and lapses without one',
  'une déclaration avec son conflit ne devient pas caduque');
select throws_ok(pg_temp.settle('e1', 'applied', 100), '23001', 'a conflict decree is settled once, now', 'ni avec un jour de règlement');
select lives_ok(pg_temp.settle('e1', 'applied'), 'elle est appliquée');

-- Paix : appliquée par une cité d'un camp d'un conflit en cours (identifiant lu sans casse).
select pg_temp.peace('p1', '101', 'e1');
select pg_temp.peace('p2', '104', 'e1');
select throws_ok(pg_temp.settle('p2', 'applied'), '23001', 'a conflict decree is applied with its effect, and lapses without one',
  'une paix d''une cité hors du conflit n''est pas appliquée');
select lives_ok(pg_temp.settle('p2', 'lapsed'), 'elle devient caduque');
select lives_ok(pg_temp.settle('p1', 'applied'), 'Kallistè fait la paix');

-- Fin : une fois, maintenant, par la clôture en cours ; au terme de ses jours, ou par la paix des deux camps.
select throws_ok(pg_temp.finish('e1', 'expired', 106), '23001', 'a conflict expires at the close of its last day',
  'un conflit n''expire pas avant son dernier jour');
select throws_ok(pg_temp.finish('e1', 'peace', 101, 'p1'), '23514', 'a conflict ends in peace when each camp has applied a peace decree',
  'la paix d''un seul camp ne le finit pas');
select throws_ok(pg_temp.finish('e1', 'peace', 101, 'p2'), '23514', 'a conflict ends in peace when each camp has applied a peace decree',
  'ni une paix caduque');
select pg_temp.peace('p3', '103', 'e1');
select lives_ok(pg_temp.settle('p3', 'applied'), 'Eurymedon fait la paix à son tour');
alter table game.decrees disable trigger decrees_guard;
update game.decrees set applied_at = now() - interval '1 hour' where id = pg_temp.d('p3');
alter table game.decrees enable trigger decrees_guard;
select throws_ok(pg_temp.finish('e1', 'peace', 101, 'p3'), '23514', 'a conflict ends in peace when each camp has applied a peace decree',
  'ni sous une paix appliquée par une clôture passée');
select throws_ok(pg_temp.svc(format('update game.conflicts set ended_at = now(), ended_day = 101, outcome = ''peace'', '
    'peace_decree_id = %L, effect_bps = 1 where id = %L', pg_temp.d('p1'), pg_temp.conflict('e1'))),
  '42501', null, 'son effet ne change pas');
insert into game.daily_closes (world_id, game_day, close_at, config_version_id)
values ('01900000-0000-7000-8000-000000000001', 101, now(), '00000000-0000-7000-8000-0000007411c1');
select throws_ok(pg_temp.finish('e1', 'peace', 101, 'p1'), '23001', 'a conflict ends by the close in progress',
  'ni par une clôture déjà enregistrée');
select lives_ok(pg_temp.finish('e1', 'peace', 102, 'p1'), 'le conflit finit par la paix des deux camps');
select is((select format('%s %s %s', outcome, ended_day, peace_decree_id = pg_temp.d('p1')) from game.conflicts
  where id = pg_temp.conflict('e1')), 'peace 102 t', 'sous le décret appliqué maintenant');
select throws_ok(pg_temp.finish('e1', 'expired', 108), '23001', 'a conflict ends once, now', 'une fois');
select pg_temp.peace('p4', '103', 'e1');
select throws_ok(pg_temp.settle('p4', 'applied'), '23001', 'a conflict decree is applied with its effect, and lapses without one',
  'une paix dans un conflit fini n''est pas appliquée');

select throws_ok(pg_temp.finish('b1', 'expired', 106), '23001', 'a conflict expires at the close of its last day', 'le blocus court');
select lives_ok(pg_temp.finish('b1', 'expired', 107), 'il expire à la clôture de son dernier jour');

select * from finish();
rollback;
