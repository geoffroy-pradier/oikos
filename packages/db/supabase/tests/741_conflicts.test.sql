begin;
select plan(27);

-- Conflits (6.5, #741). La charge d'Alice, archonte de Kallistè (101), sert à tous les décrets, posés garde levée.
-- Ligue L : Kallistè (101) et Halos (104) ; ligue M : Gamelia (122) et Delphis (123) ; Agrotera (124) est dans une ligue
-- dissoute. Kallistè déclare un embargo à Eurymedon (103), puis un blocus à la ligue M.
insert into auth.users (id, email) values ('00000000-0000-4000-8000-0000007410aa', 'conflicts-a@example.test');
insert into game.houses (id, world_id, user_id, name, blazon) values ('00000000-0000-7000-8000-0000007410a1',
  '01900000-0000-7000-8000-000000000001', '00000000-0000-4000-8000-0000007410aa', 'Alcméonides', '{}');
insert into config.versions (id, payload) values ('00000000-0000-7000-8000-0000007410c1', '{}');
insert into game.worlds (id, slug, name) values ('01900000-0000-7000-8000-000000000002', 'autre-741', 'Autre');
insert into game.cities (id, world_id, slug, name) values
  ('01900000-0000-7000-8000-000000000201', '01900000-0000-7000-8000-000000000002', 'lointaine', 'Lointaine');
alter table game.elections disable trigger elections_guard;
alter table game.offices disable trigger offices_guard;
insert into game.elections (id, world_id, city_id, office, candidacy_opens_at, voting_opens_at, voting_closes_at, term_ends_at, tallied_at)
values ('00000000-0000-7000-8000-00000074100a', '01900000-0000-7000-8000-000000000001', '01900000-0000-7000-8000-000000000101', 'archon',
  now() - interval '8 days', now() - interval '4 days', now() - interval '1 day', now() + interval '27 days', now());
insert into game.offices (id, world_id, city_id, office, house_id, election_id, starts_at, ends_at)
select id, world_id, city_id, office, '00000000-0000-7000-8000-0000007410a1', id, voting_closes_at, term_ends_at
from game.elections where id = '00000000-0000-7000-8000-00000074100a';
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
create function pg_temp.d(key text) returns uuid language sql as $$ select md5('decree-741-' || key)::uuid $$;
create function pg_temp.c(key text) returns uuid language sql as $$ select ('01900000-0000-7000-8000-000000000' || key)::uuid $$;
create function pg_temp.l(key text) returns uuid language sql as $$ select md5('league-741-' || key)::uuid $$;
create function pg_temp.conflict(key text) returns uuid language sql as $$
  select id from game.conflicts where declaration_decree_id = pg_temp.d(key)
$$;
-- Décret adopté de la cité, posé garde levée ; une paix est posée déjà appliquée, il y a une heure ou maintenant.
create function pg_temp.decree(key text, city text, model text, params jsonb, status text default 'adopted',
  applied_at timestamptz default now() - interval '1 hour') returns void
language plpgsql as $$
begin
  alter table game.decrees disable trigger decrees_guard;
  insert into game.decrees (id, world_id, city_id, model, params, office_id, proposed_by, proposed_at, voting_closes_at,
    quorum_bps, status, tallied_at, electorate, votes_for, votes_against, applied_at)
  values (pg_temp.d(key), '01900000-0000-7000-8000-000000000001', pg_temp.c(city), model, params,
    '00000000-0000-7000-8000-00000074100a', '00000000-0000-7000-8000-0000007410a1', now() - interval '6 days',
    now() - interval '4 days', 0, status, now() - interval '4 days', 0, 0, 0,
    case status when 'applied' then applied_at end);
  alter table game.decrees enable trigger decrees_guard;
end $$;
-- Déclaration par le service : le décret `key` de la cité `city`, cible et ligues lues dans les paramètres du décret.
create function pg_temp.declare(key text, kind text default 'embargo', effect integer default 5000, start_day integer default 100)
returns text language sql as $$
  select pg_temp.svc(format('insert into game.conflicts (world_id, kind, declaration_decree_id, declaring_city_id, '
    'declaring_league_id, target_city_id, target_league_id, effect_bps, start_day, end_day) '
    'select d.world_id, %L, d.id, d.city_id, (select league_id from game.league_members where city_id = d.city_id and left_at is null), '
    '(d.params ->> ''targetCityId'')::uuid, game.conflict_target_league((d.params ->> ''targetCityId'')::uuid, (d.params ->> ''targetLeagueId'')::uuid), '
    '%s, %s, %s from game.decrees d where d.id = %L', kind, effect, start_day, start_day + 7, pg_temp.d(key)))
$$;
create function pg_temp.camps(key text) returns text language sql as $$
  select string_agg(s.side || ':' || right(s.city_id::text, 3), ' ' order by s.side, s.city_id)
  from game.conflict_sides s where s.conflict_id = pg_temp.conflict(key)
$$;

-- Ligues du jeu d'essai, posées gardes levées.
alter table game.leagues disable trigger leagues_guard;
alter table game.league_members disable trigger league_members_guard;
select pg_temp.decree('fl', '101', 'league_found', '{"name": "Ligue de Délos"}', 'applied');
select pg_temp.decree('fm', '122', 'league_found', '{"name": "Ligue de Rhodes"}', 'applied');
select pg_temp.decree('fd', '124', 'league_found', '{"name": "Ligue morte"}', 'applied');
select pg_temp.decree('al', '101', 'league_admit', '{}', 'applied');
select pg_temp.decree('am', '122', 'league_admit', '{}', 'applied');
insert into game.leagues (id, world_id, name, hegemon_city_id, founding_decree_id, dissolved_at) values
  (pg_temp.l('L'), '01900000-0000-7000-8000-000000000001', 'Ligue de Délos', pg_temp.c('101'), pg_temp.d('fl'), null),
  (pg_temp.l('M'), '01900000-0000-7000-8000-000000000001', 'Ligue de Rhodes', pg_temp.c('122'), pg_temp.d('fm'), null),
  (pg_temp.l('D'), '01900000-0000-7000-8000-000000000001', 'Ligue morte', pg_temp.c('124'), pg_temp.d('fd'), now());
insert into game.league_members (league_id, world_id, city_id, entry_decree_id) values
  (pg_temp.l('L'), '01900000-0000-7000-8000-000000000001', pg_temp.c('101'), pg_temp.d('fl')),
  (pg_temp.l('L'), '01900000-0000-7000-8000-000000000001', pg_temp.c('104'), pg_temp.d('al')),
  (pg_temp.l('M'), '01900000-0000-7000-8000-000000000001', pg_temp.c('122'), pg_temp.d('fm')),
  (pg_temp.l('M'), '01900000-0000-7000-8000-000000000001', pg_temp.c('123'), pg_temp.d('am'));
set constraints game.leagues_hegemon_member, game.league_members_hegemon_member immediate;
alter table game.leagues enable trigger leagues_guard;
set constraints game.leagues_hegemon_member, game.league_members_hegemon_member deferred;
alter table game.league_members enable trigger league_members_guard;

select ok(relrowsecurity, format('règles par ligne actives sur game.%s', relname))
from pg_class where oid in ('game.conflicts'::regclass, 'game.conflict_sides'::regclass) order by relname;
select is(
  (select string_agg(table_name || '.' || column_name || ':' || privilege_type, ' ' order by table_name, column_name, privilege_type)
   from information_schema.column_privileges
   where table_schema = 'game' and table_name in ('conflicts', 'conflict_sides') and grantee = 'oikos_service' and privilege_type <> 'SELECT'),
  'conflicts.declaration_decree_id:INSERT conflicts.declaring_city_id:INSERT conflicts.declaring_league_id:INSERT '
    || 'conflicts.effect_bps:INSERT conflicts.end_day:INSERT conflicts.ended_at:UPDATE conflicts.ended_day:UPDATE '
    || 'conflicts.kind:INSERT conflicts.outcome:UPDATE conflicts.peace_decree_id:UPDATE conflicts.start_day:INSERT '
    || 'conflicts.target_city_id:INSERT conflicts.target_league_id:INSERT conflicts.world_id:INSERT',
  'le service ne choisit ni identifiant, ni date, ni camp, et ne modifie que la fin d''un conflit : liste figée');
select is(
  (select string_agg(table_name || ':' || grantee || ':' || privilege_type, ' ' order by table_name, grantee, privilege_type)
   from information_schema.role_table_grants
   where table_schema = 'game' and table_name in ('conflicts', 'conflict_sides') and grantee in ('anon', 'authenticated', 'oikos_service')
     and privilege_type <> 'SELECT'),
  null, 'aucune suppression, aucune écriture de table entière, rien pour les joueurs');

-- Obstacles, lus par la clôture et par l'API.
create function pg_temp.obstacle(city text, target_city text, target_league uuid default null) returns text language sql as $$
  select game.conflict_obstacle('01900000-0000-7000-8000-000000000001', pg_temp.c(city), pg_temp.c(target_city), target_league)
$$;
select is(pg_temp.obstacle('101', '103'), null, 'Kallistè peut viser Eurymedon');
select is(pg_temp.obstacle('101', null, pg_temp.l('M')), null, 'ou la ligue M');
select is(pg_temp.obstacle('101', '101'), 'same_camp', 'pas elle-même');
select is(pg_temp.obstacle('101', '104'), 'same_camp', 'ni une cité de sa ligue');
select is(pg_temp.obstacle('104', null, pg_temp.l('L')), 'same_camp', 'ni sa ligue');
select is(pg_temp.obstacle('101', null, pg_temp.l('D')), 'target_inactive', 'ni une ligue dissoute');
select is(pg_temp.obstacle('101', '201'), 'target_inactive', 'ni une cité d''un autre monde');
select is(pg_temp.obstacle('101', '103', pg_temp.l('M')), 'target_inactive', 'ni une cité et une ligue à la fois');

-- Déclaration : par le décret adopté de la cité, du genre et vers la cible votés ; la base écrit les camps.
select pg_temp.decree('e1', '101', 'conflict_declare', '{"kind": "embargo", "targetCityId": "01900000-0000-7000-8000-000000000103"}');
select pg_temp.decree('x1', '101', 'conflict_declare', '{"kind": "blockade", "targetCityId": "01900000-0000-7000-8000-000000000103"}', 'rejected');
select throws_ok(pg_temp.declare('x1', 'blockade', 0), '23514', 'a conflict is declared by an adopted decree of its city, with the leagues of the day', 'un décret rejeté ne déclare rien');
select throws_ok(pg_temp.declare('e1', 'blockade', 0), '23514', 'a conflict is declared by an adopted decree of its city, with the leagues of the day', 'ni un autre genre que celui voté');
select throws_ok(pg_temp.svc(format('insert into game.conflicts (world_id, kind, declaration_decree_id, declaring_city_id, '
    'target_city_id, effect_bps, start_day, end_day) values (%L, ''embargo'', %L, %L, %L, 5000, 100, 107)',
    '01900000-0000-7000-8000-000000000001', pg_temp.d('e1'), pg_temp.c('101'), pg_temp.c('103'))),
  '23514', 'a conflict is declared by an adopted decree of its city, with the leagues of the day', 'ni sans la ligue de la cité qui déclare');
select throws_ok(pg_temp.declare('e1', 'embargo', 5000, -1), '23514', null, 'un jour de jeu n''est pas négatif');
insert into game.daily_closes (world_id, game_day, close_at, config_version_id)
values ('01900000-0000-7000-8000-000000000001', 100, now(), '00000000-0000-7000-8000-0000007410c1');
select throws_ok(pg_temp.declare('e1'), '23001', 'a conflict is declared by the close of its first day', 'ni par une clôture déjà enregistrée');
select lives_ok(pg_temp.declare('e1', 'embargo', 5000, 101), 'Kallistè déclare un embargo à Eurymedon');
select is(pg_temp.camps('e1'), 'declarer:101 declarer:104 target:103', 'sa ligue entre au conflit avec elle');
select throws_ok(pg_temp.svc(format('insert into game.conflict_sides (conflict_id, world_id, city_id, side) values (%L, %L, %L, ''target'')',
    pg_temp.conflict('e1'), '01900000-0000-7000-8000-000000000001', pg_temp.c('105'))),
  '42501', null, 'le service n''écrit aucun camp');
select is(pg_temp.obstacle('104', '103'), 'in_conflict', 'Halos et Eurymedon sont déjà opposées');
select is(pg_temp.obstacle('103', '101'), 'in_conflict', 'dans les deux sens');
select is(pg_temp.obstacle('104', '105'), null, 'Halos peut viser une autre cité');

-- Une ligue visée : toutes ses cités ; le camp d'une cité déjà opposée refuse un second conflit.
select pg_temp.decree('b1', '101', 'conflict_declare', format('{"kind": "blockade", "targetLeagueId": "%s"}', pg_temp.l('M'))::jsonb);
select pg_temp.decree('b2', '103', 'conflict_declare', '{"kind": "privateering", "targetCityId": "01900000-0000-7000-8000-000000000104"}');
select throws_ok(pg_temp.declare('b1', 'blockade', 1, 101), '23514', 'new row for relation "conflicts" violates check constraint "conflicts_blockade_rate"', 'un blocus n''a pas de taux');
select lives_ok(pg_temp.declare('b1', 'blockade', 0, 101), 'Kallistè déclare un blocus à la ligue M');
select is(pg_temp.camps('b1'), 'declarer:101 declarer:104 target:122 target:123', 'les cités de la ligue M sont le camp visé');
select throws_ok(pg_temp.declare('b2', 'privateering', 5000, 101), '23514', 'two cities are opposed in one conflict at most (in_conflict)',
  'Eurymedon ne déclare pas un second conflit à Halos, déjà son adversaire');

select * from finish();
rollback;
