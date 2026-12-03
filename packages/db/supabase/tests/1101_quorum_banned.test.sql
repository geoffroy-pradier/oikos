begin;
select plan(18);

-- Quorum sans les comptes exclus (6.3, 6.4 ; ticket 1101, point 6 ; resserré par le ticket 1414).
-- Kallistè (101) : Alice (archonte), Bob, Chloé et Dion, citoyens depuis dix jours. Bob est exclu depuis deux jours, avant la fin des votes ; Chloé est suspendue ; Dion
-- est exclu à l'instant, après la fin des votes. Deux décrets D et G (quorum 60 %) et un ostracisme O (quorum 60 %),
-- clos depuis une heure : Alice et Chloé ont voté pour D et G et nommé Dion dans O. Tout est posé garde levée.
insert into auth.users (id, email)
select ('00000000-0000-4000-8000-0000011011a' || u)::uuid, 'quorum-1101-' || u || '@example.test'
from unnest(array['a', 'b', 'c', 'd', '8', '9']) u;
insert into game.houses (id, world_id, user_id, name, blazon)
select ('00000000-0000-7000-8000-0000011011' || u || '1')::uuid, '01900000-0000-7000-8000-000000000001',
       ('00000000-0000-4000-8000-0000011011a' || u)::uuid, n, '{}'
from (values ('a', 'Alcméonides'), ('b', 'Philaïdes'), ('c', 'Bouzyges'), ('d', 'Étéoboutades')) as v (u, n);
insert into game.citizenships (house_id, city_id)
select ('00000000-0000-7000-8000-0000011011' || u || '1')::uuid, '01900000-0000-7000-8000-000000000101'
from unnest(array['a', 'b', 'c', 'd']) u;
alter table game.citizenships disable trigger citizenships_guard;
update game.citizenships set status = 'citizen', since = now() - interval '10 days'
where house_id::text like '00000000-0000-7000-8000-0000011011%';
alter table game.citizenships enable trigger citizenships_guard;
-- Sanctions prononcées par 8, validées par 9.
insert into admin.sanctions (user_id, kind, reason, author_id, validated_by, starts_at, ends_at) values
  ('00000000-0000-4000-8000-0000011011ab', 'ban', 'Fraude', '00000000-0000-4000-8000-0000011011a8',
   '00000000-0000-4000-8000-0000011011a9', now() - interval '2 days', null),
  ('00000000-0000-4000-8000-0000011011ac', 'suspension', 'Insultes', '00000000-0000-4000-8000-0000011011a8',
   null, now() - interval '2 days', now() + interval '5 days'),
  ('00000000-0000-4000-8000-0000011011ad', 'ban', 'Fraude', '00000000-0000-4000-8000-0000011011a8',
   '00000000-0000-4000-8000-0000011011a9', now(), null);
alter table game.elections disable trigger elections_guard;
alter table game.offices disable trigger offices_guard;
alter table game.decrees disable trigger decrees_guard;
alter table game.decree_votes disable trigger decree_votes_guard;
alter table game.ostracisms disable trigger ostracisms_guard;
alter table game.ostraca disable trigger ostraca_guard;
insert into game.elections (id, world_id, city_id, office, candidacy_opens_at, voting_opens_at, voting_closes_at, term_ends_at, tallied_at)
values ('00000000-0000-7000-8000-00000110110e', '01900000-0000-7000-8000-000000000001', '01900000-0000-7000-8000-000000000101', 'archon',
  now() - interval '8 days', now() - interval '4 days', now() - interval '3 days', now() + interval '25 days', now());
insert into game.offices (id, world_id, city_id, office, house_id, election_id, starts_at, ends_at)
select id, world_id, city_id, office, '00000000-0000-7000-8000-0000011011a1', id, voting_closes_at, term_ends_at
from game.elections where id = '00000000-0000-7000-8000-00000110110e';
insert into game.decrees (id, world_id, city_id, model, params, office_id, proposed_by, proposed_at, voting_closes_at, quorum_bps,
  status, tallied_at, electorate, votes_for, votes_against)
select ('00000000-0000-7000-8000-0000011011d' || d)::uuid, '01900000-0000-7000-8000-000000000001', '01900000-0000-7000-8000-000000000101',
       m, p::jsonb, '00000000-0000-7000-8000-00000110110e', '00000000-0000-7000-8000-0000011011a1', now() - interval '3 days',
       c, 6000, s, case s when 'adopted' then now() - interval '2 days' end, case s when 'adopted' then 4 end,
       case s when 'adopted' then 4 end, case s when 'adopted' then 0 end
from (values ('1', 'public_works', '{"amountOboles": 600}', now() - interval '1 hour', 'proposed'),
  ('3', 'public_works', '{"amountOboles": 600}', now() - interval '1 hour', 'proposed'),
  ('2', 'ostracism', '{}', now() - interval '2 days', 'adopted'),
  ('4', 'ostracism', '{}', now() - interval '2 days', 'adopted')) as v (d, m, p, c, s);
insert into game.decree_votes (decree_id, house_id, approve, cast_at)
select ('00000000-0000-7000-8000-0000011011d' || d)::uuid, ('00000000-0000-7000-8000-0000011011' || h || '1')::uuid, true,
       now() - interval '2 days'
from unnest(array['1', '3']) d, unnest(array['a', 'c']) h;
insert into game.ostracisms (id, world_id, city_id, decree_id, opened_at, voting_closes_at, quorum_bps, ostracism_days)
values ('00000000-0000-7000-8000-0000011011e2', '01900000-0000-7000-8000-000000000001', '01900000-0000-7000-8000-000000000101',
  '00000000-0000-7000-8000-0000011011d2', now() - interval '2 days', now() - interval '1 hour', 6000, 7);
insert into game.ostraca (ostracism_id, house_id, target_house_id, cast_at)
select '00000000-0000-7000-8000-0000011011e2', ('00000000-0000-7000-8000-0000011011' || h || '1')::uuid,
       '00000000-0000-7000-8000-0000011011d1', now() - interval '1 day'
from unnest(array['a', 'c']) h;
alter table game.elections enable trigger elections_guard;
alter table game.offices enable trigger offices_guard;
alter table game.decrees enable trigger decrees_guard;
alter table game.decree_votes enable trigger decree_votes_guard;
alter table game.ostracisms enable trigger ostracisms_guard;
alter table game.ostraca enable trigger ostraca_guard;

create function pg_temp.as_service(statement text) returns text language sql as $$
  select format('select set_config(''role'', ''oikos_service'', true); %s; select set_config(''role'', ''none'', true)', statement)
$$;
create function pg_temp.tally_decree(decree text, status text, electorate int) returns text language sql as $$
  select pg_temp.as_service(format('update game.decrees set status = %L, tallied_at = now(), electorate = %s, votes_for = 2, '
    'votes_against = 0 where id = %L', status, electorate, '00000000-0000-7000-8000-0000011011d' || decree))
$$;
create function pg_temp.tally_ostracism(ostracism text, outcome text, electorate int) returns text language sql as $$
  select pg_temp.as_service(format('update game.ostracisms set tallied_at = now(), electorate = %s, ballots = 2, outcome = %L, '
    'ostracized_house_id = %s, ends_at = %s where id = %L',
    electorate, outcome, case outcome when 'ostracized' then '''00000000-0000-7000-8000-0000011011d1''' else 'null' end,
    case outcome when 'ostracized' then 'now() + interval ''7 days''' else 'null' end,
    '00000000-0000-7000-8000-0000011011e' || ostracism))
$$;

select is((select array_agg(game.house_banned(('00000000-0000-7000-8000-0000011011' || u || '1')::uuid, now() - interval '1 hour')
            order by u) from unnest(array['a', 'b', 'c', 'd']) u),
  array[false, true, false, false], 'à la fin des votes, seul Bob est exclu : ni Chloé, suspendue, ni Dion, exclu après');
-- Décrets : seul le corps sans Bob (3) est admis (#1414). Un corps forgé est refusé même quand l'issue écrite le
-- suit : plus grand (5, deux voix sur cinq manquent 60 %), plus petit (2), ou celui du moteur d'avant, Bob compris (4).
select throws_ok(pg_temp.tally_decree('1', 'rejected', 3), '23001', 'a decree tally follows its votes',
  'sur trois citoyens comptés, Bob exclu, deux pour atteignent 60 % : pas de rejet');
select throws_ok(pg_temp.tally_decree('1', 'adopted', 5), '23001', 'a decree tally follows its votes',
  'ni un autre corps électoral');
select throws_ok(pg_temp.tally_decree('1', 'rejected', 5), '23001', 'a decree tally follows its votes',
  'ni un corps forgé plus grand, l''issue suivant ce corps : rejeté sur cinq');
select throws_ok(pg_temp.tally_decree('1', 'adopted', 2), '23001', 'a decree tally follows its votes',
  'ni un corps forgé plus petit que le vrai, à la même issue : adopté sur deux');
select lives_ok(pg_temp.tally_decree('1', 'adopted', 3), 'deux pour sur trois citoyens comptés, quorum de 60 % : adopté');
select throws_ok(pg_temp.tally_decree('3', 'rejected', 4), '23001', 'a decree tally follows its votes',
  'le décompte du moteur d''avant, Bob compris, est refusé : rejeté sur quatre citoyens');
select throws_ok(pg_temp.tally_decree('3', 'adopted', 4), '23001', 'a decree tally follows its votes',
  'ni sur ce corps avec l''issue du vrai');
select lives_ok(pg_temp.tally_decree('3', 'adopted', 3), 'le décompte sans Bob passe après le refus de l''ancien');
-- Ostracismes : de même.
select throws_ok(pg_temp.tally_ostracism('2', 'no_quorum', 3), '23001', 'an ostracism tally follows its ostraca',
  'sur trois citoyens comptés, deux bulletins atteignent 60 % : quorum atteint');
select throws_ok(pg_temp.tally_ostracism('2', 'no_quorum', 5), '23001', 'an ostracism tally follows its ostraca',
  'ni un corps forgé plus grand, l''issue suivant ce corps : quorum manqué sur cinq');
select throws_ok(pg_temp.tally_ostracism('2', 'ostracized', 2), '23001', 'an ostracism tally follows its ostraca',
  'ni un corps forgé plus petit que le vrai, à la même issue : ostracisé sur deux');
select lives_ok(pg_temp.tally_ostracism('2', 'ostracized', 3), 'deux bulletins sur trois citoyens comptés : Dion est ostracisé');
-- Second vote d'ostracisme, ouvert après le premier, posé garde levée.
alter table game.ostracisms disable trigger ostracisms_guard;
alter table game.ostraca disable trigger ostraca_guard;
insert into game.ostracisms (id, world_id, city_id, decree_id, opened_at, voting_closes_at, quorum_bps, ostracism_days)
values ('00000000-0000-7000-8000-0000011011e4', '01900000-0000-7000-8000-000000000001', '01900000-0000-7000-8000-000000000101',
  '00000000-0000-7000-8000-0000011011d4', now() - interval '2 days', now() - interval '1 hour', 6000, 7);
insert into game.ostraca (ostracism_id, house_id, target_house_id, cast_at)
select '00000000-0000-7000-8000-0000011011e4', ('00000000-0000-7000-8000-0000011011' || h || '1')::uuid,
       '00000000-0000-7000-8000-0000011011d1', now() - interval '1 day'
from unnest(array['a', 'c']) h;
alter table game.ostracisms enable trigger ostracisms_guard;
alter table game.ostraca enable trigger ostraca_guard;
select throws_ok(pg_temp.tally_ostracism('4', 'no_quorum', 4), '23001', 'an ostracism tally follows its ostraca',
  'le décompte du moteur d''avant, Bob compris, est refusé : quorum manqué sur quatre');
select throws_ok(pg_temp.tally_ostracism('4', 'ostracized', 4), '23001', 'an ostracism tally follows its ostraca',
  'ni sur ce corps avec l''issue du vrai');
select lives_ok(pg_temp.tally_ostracism('4', 'ostracized', 3), 'le décompte sans Bob passe après le refus de l''ancien');
select ok(not has_function_privilege('authenticated', 'game.house_banned(uuid, timestamptz)', 'execute'),
  'les joueurs ne demandent pas qui est exclu');
select ok(has_function_privilege('oikos_service', 'game.house_banned(uuid, timestamptz)', 'execute'),
  'le moteur compte comme la base');

select * from finish();
rollback;
