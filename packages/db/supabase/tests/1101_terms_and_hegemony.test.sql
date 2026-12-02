begin;
select plan(14);

-- Mandats sans recouvrement (6.2) et hégémon membre de sa ligue à la validation (6.5) ; ticket 1101, points 1 et 2.
-- Alice est archonte de Kallistè (101) pour le mandat de l'élection A, posé garde levée ; sa charge sert aux décrets.
insert into auth.users (id, email) values ('00000000-0000-4000-8000-0000011010aa', 'terms-1101-a@example.test');
insert into game.houses (id, world_id, user_id, name, blazon) values ('00000000-0000-7000-8000-0000011010a1',
  '01900000-0000-7000-8000-000000000001', '00000000-0000-4000-8000-0000011010aa', 'Alcméonides', '{}');
alter table game.elections disable trigger elections_guard;
alter table game.offices disable trigger offices_guard;
insert into game.elections (id, world_id, city_id, office, candidacy_opens_at, voting_opens_at, voting_closes_at, term_ends_at, tallied_at)
values ('00000000-0000-7000-8000-00000110100a', '01900000-0000-7000-8000-000000000001', '01900000-0000-7000-8000-000000000101', 'archon',
  now() - interval '8 days', now() - interval '4 days', now() - interval '1 day', now() + interval '27 days', now());
insert into game.offices (id, world_id, city_id, office, house_id, election_id, starts_at, ends_at)
select id, world_id, city_id, office, '00000000-0000-7000-8000-0000011010a1', id, voting_closes_at, term_ends_at
from game.elections where id = '00000000-0000-7000-8000-00000110100a';
alter table game.elections enable trigger elections_guard;
alter table game.offices enable trigger offices_guard;

create function pg_temp.as_service(statement text) returns void language plpgsql as $$
begin
  perform set_config('role', 'oikos_service', true);
  execute statement;
  perform set_config('role', 'none', true);
end $$;
create function pg_temp.c(key text) returns uuid language sql as $$ select ('01900000-0000-7000-8000-000000000' || key)::uuid $$;
-- Élection ouverte maintenant par le service : mandat de `starts` à `starts + 28 jours`.
create function pg_temp.open(city text, starts text) returns text language sql as $$
  select format('select pg_temp.as_service(%L)', format(
    'insert into game.elections (world_id, city_id, office, candidacy_opens_at, voting_opens_at, voting_closes_at, term_ends_at) '
    'values (%L, %L, %L, now(), (%s) - interval ''1 hour'', %s, (%s) + interval ''28 days'')',
    '01900000-0000-7000-8000-000000000001', pg_temp.c(city), 'archon', starts, starts, starts))
$$;
-- Charge posée garde levée, pour l'élection ouverte de la cité, de `starts` à la fin de son mandat.
create function pg_temp.fill(city text, starts text) returns text language sql as $$
  select format($f$alter table game.offices disable trigger offices_guard;
    insert into game.offices (world_id, city_id, office, house_id, election_id, starts_at, ends_at)
    select world_id, city_id, office, '00000000-0000-7000-8000-0000011010a1', id, %s, term_ends_at from game.elections
    where city_id = %L and tallied_at is null;
    alter table game.offices enable trigger offices_guard;$f$, starts, pg_temp.c(city))
$$;

-- Point 1 : le service ouvre à Kallistè une élection B dont le mandat recouvre celui d'Alice (A). Une élection seule ne
-- fait pas d'archonte ; la charge qu'elle pourvoirait est refusée, même hors de la garde des charges.
select lives_ok(pg_temp.open('101', 'now() + interval ''10 days'''), 'le service ouvre l''élection B');
select throws_ok(pg_temp.fill('101', 'voting_closes_at'), '23P01', null,
  'deux archontes de Kallistè ne sont jamais en charge en même temps');
select lives_ok(pg_temp.open('103', 'now() + interval ''10 days''') || '; ' || pg_temp.fill('103', 'voting_closes_at'),
  'une autre cité a ses propres charges');
select lives_ok(
  pg_temp.fill('101', '(select term_ends_at from game.elections where id = ''00000000-0000-7000-8000-00000110100a'')'),
  'la charge suivante commence à la fin de la précédente');

-- Une charge quittée (ostracisme) garde la période qu'elle a exercée : Ampelos (104), charge d'Alice quittée à l'instant,
-- puis une élection suivante, posées garde levée.
alter table game.elections disable trigger elections_guard;
alter table game.offices disable trigger offices_guard;
insert into game.elections (id, world_id, city_id, office, candidacy_opens_at, voting_opens_at, voting_closes_at, term_ends_at, tallied_at)
select ('00000000-0000-7000-8000-0000011010c' || k)::uuid, '01900000-0000-7000-8000-000000000001', pg_temp.c('104'), 'archon',
       now() - interval '9 days', now() - interval '8 days', now() - (d || ' days')::interval, now() + interval '26 days', now()
from (values ('1', 2), ('2', 1)) as v (k, d);
insert into game.offices (world_id, city_id, office, house_id, election_id, starts_at, ends_at, vacated_at)
select world_id, city_id, office, '00000000-0000-7000-8000-0000011010a1', id, voting_closes_at, term_ends_at, now()
from game.elections where id = '00000000-0000-7000-8000-0000011010c1';
alter table game.elections enable trigger elections_guard;
alter table game.offices enable trigger offices_guard;
create function pg_temp.next(starts text) returns text language sql as $$
  select format($f$alter table game.offices disable trigger offices_guard;
    insert into game.offices (world_id, city_id, office, house_id, election_id, starts_at, ends_at)
    select world_id, city_id, office, '00000000-0000-7000-8000-0000011010a1', id, %s, term_ends_at from game.elections
    where id = '00000000-0000-7000-8000-0000011010c2';
    alter table game.offices enable trigger offices_guard;$f$, starts)
$$;
select throws_ok(pg_temp.next('now() - interval ''1 hour'''), '23P01', null,
  'une charge ne recouvre pas la période qu''une charge quittée a exercée');
select lives_ok(pg_temp.next('now()'), 'elle peut commencer à l''instant où l''autre est quittée');

-- Point 2 : décrets adoptés posés garde levée, écritures du service vérifiées à la validation.
create function pg_temp.d(key text) returns uuid language sql as $$ select md5('decree-1101-' || key)::uuid $$;
create function pg_temp.decree(key text, city text, model text, params jsonb) returns void language plpgsql as $$
begin
  alter table game.decrees disable trigger decrees_guard;
  insert into game.decrees (id, world_id, city_id, model, params, office_id, proposed_by, proposed_at, voting_closes_at,
    quorum_bps, status, tallied_at, electorate, votes_for, votes_against)
  values (pg_temp.d(key), '01900000-0000-7000-8000-000000000001', pg_temp.c(city), model, params,
    '00000000-0000-7000-8000-00000110100a', '00000000-0000-7000-8000-0000011010a1', now() - interval '6 days',
    now() - interval '4 days', 0, 'adopted', now() - interval '4 days', 0, 0, 0);
  alter table game.decrees enable trigger decrees_guard;
end $$;
create function pg_temp.check(statement text) returns text language sql as $$
  select format('select pg_temp.as_service(%L)', 'set constraints all deferred; ' || statement || ' set constraints all immediate')
$$;
create function pg_temp.found(key text, city text, name text) returns text language sql as $$
  select format('insert into game.leagues (world_id, name, hegemon_city_id, founding_decree_id) values (%L, %L, %L, %L);',
    '01900000-0000-7000-8000-000000000001', name, pg_temp.c(city), pg_temp.d(key))
$$;
create function pg_temp.enter(key text, city text) returns text language sql as $$
  select format('insert into game.league_members (league_id, world_id, city_id, entry_decree_id) '
    'select id, world_id, %L, %L from game.leagues where founding_decree_id = %L;', pg_temp.c(city), pg_temp.d(key), pg_temp.d(key))
$$;
create function pg_temp.leave(city text) returns text language sql as $$
  select format('update game.league_members set left_at = now(), exit_reason = ''left'', exit_decree_id = %L '
    'where city_id = %L and left_at is null;', pg_temp.d('leave' || city), pg_temp.c(city))
$$;
select pg_temp.decree('f1', '101', 'league_found', '{"name": "Ligue de Délos"}');
select pg_temp.decree('f3', '103', 'league_found', '{"name": "Ligue de Paros"}');
select pg_temp.decree('a4', '101', 'league_admit', '{}');
select pg_temp.decree('leave101', '101', 'league_leave', '{}');
select pg_temp.decree('leave104', '104', 'league_leave', '{}');

select throws_ok(pg_temp.check(pg_temp.found('f3', '103', 'Ligue de Paros')), '23514',
  'an active league has its hegemon among its members', 'une ligue n''est pas fondée sans sa fondatrice');
select lives_ok(pg_temp.check(pg_temp.found('f1', '101', 'Ligue de Délos') || pg_temp.enter('f1', '101')),
  'Kallistè fonde la ligue de Délos et en est membre');
-- Ampelos (104) y entre, posée garde levée, après Kallistè.
alter table game.league_members disable trigger league_members_guard;
insert into game.league_members (league_id, world_id, city_id, entry_decree_id)
select id, world_id, pg_temp.c('104'), pg_temp.d('a4') from game.leagues
where founding_decree_id = pg_temp.d('f1');
alter table game.league_members enable trigger league_members_guard;
select lives_ok('set constraints all immediate', 'la ligue de Délos a deux membres, dont son hégémon');
set constraints all deferred;

select throws_ok(pg_temp.check(pg_temp.leave('101')), '23514', 'an active league has its hegemon among its members',
  'l''hégémon ne part pas sans que l''hégémonie passe');
select lives_ok(pg_temp.check(pg_temp.leave('101') || format('update game.leagues set hegemon_city_id = %L '
    'where founding_decree_id = %L;', pg_temp.c('104'), pg_temp.d('f1'))),
  'il part, et l''hégémonie passe à Ampelos');
select throws_ok(pg_temp.check(pg_temp.leave('104')), '23514', 'an active league has its hegemon among its members',
  'le dernier membre ne part pas sans que la ligue se dissolve');
select lives_ok(pg_temp.check(pg_temp.leave('104') || format('update game.leagues set dissolved_at = now() '
    'where founding_decree_id = %L;', pg_temp.d('f1'))),
  'il part avec la dissolution de la ligue');
select is((select dissolved_at = now() from game.leagues where founding_decree_id = pg_temp.d('f1')), true,
  'la ligue de Délos est dissoute');

select * from finish();
rollback;
