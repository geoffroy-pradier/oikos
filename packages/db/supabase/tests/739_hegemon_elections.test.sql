begin;
select plan(42);

-- Élection de l'hégémon (6.5, #739). Posés gardes levées : un archonte par cité, en charge (a : Kallistè 101, b : Elaia
-- 103, d : Halos 105, f : Dikaia 121, 0 : Gamelia 122) ; à Ampelos (104), une charge finie (c), une charge quittée (e) et
-- une charge qui commence demain (cf). Ligues : L (101 hégémon, 103, 104 ; 105 l'a quittée), vote ouvert ; N (121 hégémon,
-- 122, 123, 124 partie à l'instant, 105 entrée à l'instant), T (125 hégémon, 126), Z (127 seule) et D (128, dissoute),
-- votes clos depuis une heure.
insert into auth.users (id, email)
select ('00000000-0000-4000-8000-0000007390a' || u)::uuid, 'hegemon-' || u || '@example.test'
from unnest(array['a', 'b', 'c', 'd', 'e', 'f', '0']) u;
insert into game.houses (id, world_id, user_id, name, blazon)
select ('00000000-0000-7000-8000-0000007390' || u || '1')::uuid, '01900000-0000-7000-8000-000000000001',
       ('00000000-0000-4000-8000-0000007390a' || u)::uuid, n, '{}'
from (values ('a', 'Alcméonides'), ('b', 'Philaïdes'), ('c', 'Bouzyges'), ('d', 'Eunides'), ('e', 'Phytalides'),
  ('f', 'Glaucides'), ('0', 'Kérykes')) as v (u, n);
create function pg_temp.c(key text) returns uuid language sql as $$ select ('01900000-0000-7000-8000-000000000' || key)::uuid $$;
create function pg_temp.id(key text) returns uuid language sql as $$ select md5('hegemon-739-' || key)::uuid $$;
create function pg_temp.guards(state text) returns void language plpgsql as $$
declare t text;
begin
  if state = 'enable' then
    set constraints game.leagues_hegemon_member, game.league_members_hegemon_member immediate;
  end if;
  foreach t in array array['elections', 'offices', 'decrees', 'leagues', 'league_members', 'hegemon_elections', 'hegemon_ballots'] loop
    execute format('alter table game.%I %s trigger %I', t, state, t || '_guard');
  end loop;
  if state = 'enable' then
    set constraints game.leagues_hegemon_member, game.league_members_hegemon_member deferred;
  end if;
end $$;
select pg_temp.guards('disable');
insert into game.elections (id, world_id, city_id, office, candidacy_opens_at, voting_opens_at, voting_closes_at, term_ends_at, tallied_at)
select pg_temp.id('e' || u), '01900000-0000-7000-8000-000000000001', pg_temp.c(c), 'archon', s - interval '3 days',
       s - interval '2 days', s, s + interval '27 days', now() - interval '1 hour'
from (values ('a', '101', now() - interval '1 day'), ('b', '103', now() - interval '1 day'), ('c', '104', now() - interval '29 days'),
  ('d', '105', now() - interval '1 day'), ('e', '104', now() - interval '1 day'), ('f', '121', now() - interval '1 day'),
  ('0', '122', now() - interval '1 day'), ('cf', '104', now() + interval '1 day')) as v (u, c, s);
insert into game.offices (id, world_id, city_id, office, house_id, election_id, starts_at, ends_at, vacated_at)
select pg_temp.id('o' || u), e.world_id, e.city_id, 'archon', ('00000000-0000-7000-8000-0000007390' || left(u, 1) || '1')::uuid, e.id,
       e.voting_closes_at, e.term_ends_at, case u when 'e' then now() - interval '1 hour' end
from unnest(array['a', 'b', 'c', 'd', 'e', 'f', '0', 'cf']) u join game.elections e on e.id = pg_temp.id('e' || u);
-- Décret d'entrée de chaque membre (une fondation par ligue), puis les ligues et leurs membres.
insert into game.decrees (id, world_id, city_id, model, params, office_id, proposed_by, proposed_at, voting_closes_at,
  quorum_bps, status, tallied_at, electorate, votes_for, votes_against, applied_at)
select pg_temp.id('d' || c), '01900000-0000-7000-8000-000000000001', pg_temp.c(left(c, 3)), 'league_found', '{"name": "Ligue"}',
       o.id, o.house_id, now() - interval '9 days', now() - interval '7 days', 0, 'applied', now() - interval '7 days', 0, 0, 0,
       now() - interval '7 days'
from unnest(array['101', '103', '104', '105', '105L', '121', '122', '123', '124', '125', '126', '127', '128']) c,
     game.offices o where o.id = pg_temp.id('oa');
insert into game.leagues (id, world_id, name, hegemon_city_id, founding_decree_id, founded_at, dissolved_at)
select pg_temp.id('l' || k), '01900000-0000-7000-8000-000000000001', 'Ligue ' || k, pg_temp.c(c), pg_temp.id('d' || c),
       now() - interval '7 days', case k when 'D' then now() - interval '1 day' end
from (values ('L', '101'), ('N', '121'), ('T', '125'), ('Z', '127'), ('D', '128')) as v (k, c);
insert into game.league_members (league_id, world_id, city_id, entry_decree_id, joined_at, left_at, exit_reason)
select pg_temp.id('l' || k), '01900000-0000-7000-8000-000000000001', pg_temp.c(left(c, 3)), pg_temp.id('d' || c),
       case c when '105' then now() else now() - interval '7 days' end,
       case c when '124' then now() when '128' then now() - interval '1 day' when '105L' then now() - interval '2 days' end,
       case when c in ('124', '128', '105L') then 'dissolved' end
from (values ('L', '101'), ('L', '103'), ('L', '104'), ('L', '105L'), ('N', '121'), ('N', '122'), ('N', '123'), ('N', '124'), ('N', '105'),
  ('T', '125'), ('T', '126'), ('Z', '127'), ('D', '128')) as v (k, c);
insert into game.hegemon_elections (id, world_id, league_id, voting_opens_at, voting_closes_at, term_ends_at, created_at)
select pg_temp.id('h' || k), '01900000-0000-7000-8000-000000000001', pg_temp.id('l' || k), now() - interval '3 days',
       case k when 'L' then now() + interval '1 day' else now() - interval '1 hour' end, now() + interval '20 days',
       now() - interval '4 days'
from unnest(array['L', 'N', 'T', 'Z', 'D']) k;
-- N : 122 et 105 (entrée à l'instant) choisissent 122, 121 choisit 105 ; 123 choisit 124 et 124 choisit 121, partie à
-- l'instant : ni l'un ni l'autre ne compte. T : 125 et 126 se choisissent l'une l'autre.
insert into game.hegemon_ballots (election_id, world_id, city_id, office_id, candidate_city_id, cast_at)
select pg_temp.id('h' || k), '01900000-0000-7000-8000-000000000001', pg_temp.c(c), pg_temp.id('oa'), pg_temp.c(t),
       now() - interval '2 hours'
from (values ('N', '121', '105'), ('N', '122', '122'), ('N', '105', '122'), ('N', '123', '124'), ('N', '124', '121'),
  ('T', '125', '126'), ('T', '126', '125')) as v (k, c, t);
select pg_temp.guards('enable');

create function pg_temp.as_service(statement text) returns void language plpgsql as $$
begin
  perform set_config('role', 'oikos_service', true);
  execute statement;
  perform set_config('role', 'none', true);
end $$;
create function pg_temp.svc(statement text) returns text language sql as $$
  select format('select pg_temp.as_service(%L)', statement)
$$;
-- Bulletin de la cité `city`, par la charge `office`, pour `candidate`, à la dernière élection de la ligue `league`.
create function pg_temp.vote(league text, city text, office text, candidate text) returns text language sql as $$
  select pg_temp.svc(format('insert into game.hegemon_ballots (election_id, world_id, city_id, office_id, candidate_city_id) '
    'values (%L, %L, %L, %L, %L)', (select e.id from game.hegemon_elections e where e.league_id = pg_temp.id('l' || league)
    order by e.voting_closes_at desc limit 1), '01900000-0000-7000-8000-000000000001', pg_temp.c(city),
    pg_temp.id('o' || office), pg_temp.c(candidate)))
$$;
create function pg_temp.tally(league text, ballots integer, outcome text, hegemon text) returns text language sql as $$
  select pg_temp.svc(format('update game.hegemon_elections set tallied_at = now(), ballots = %s, outcome = %L, '
    'hegemon_city_id = %L where id = %L', ballots, outcome, pg_temp.c(hegemon), pg_temp.id('h' || league)))
$$;

select ok(relrowsecurity, format('règles par ligne actives sur game.%s', relname))
from pg_class where oid in ('game.hegemon_elections'::regclass, 'game.hegemon_ballots'::regclass) order by relname;
select is(
  (select string_agg(table_name || '.' || column_name || ':' || privilege_type, ' ' order by table_name, column_name, privilege_type)
   from information_schema.column_privileges
   where table_schema = 'game' and table_name in ('hegemon_elections', 'hegemon_ballots') and grantee = 'oikos_service'
     and privilege_type <> 'SELECT'),
  'hegemon_ballots.candidate_city_id:INSERT hegemon_ballots.city_id:INSERT hegemon_ballots.election_id:INSERT '
    || 'hegemon_ballots.office_id:INSERT hegemon_ballots.world_id:INSERT hegemon_elections.ballots:UPDATE '
    || 'hegemon_elections.hegemon_city_id:UPDATE hegemon_elections.league_id:INSERT hegemon_elections.outcome:UPDATE '
    || 'hegemon_elections.tallied_at:UPDATE hegemon_elections.term_ends_at:INSERT hegemon_elections.voting_closes_at:INSERT '
    || 'hegemon_elections.voting_opens_at:INSERT hegemon_elections.world_id:INSERT',
  'le service ne choisit ni identifiant, ni date d''ouverture ou de bulletin : liste figée');
select is(
  (select string_agg(table_name || ':' || grantee || ':' || privilege_type, ' ')
   from information_schema.role_table_grants
   where table_schema = 'game' and table_name in ('hegemon_elections', 'hegemon_ballots')
     and grantee in ('anon', 'authenticated', 'oikos_service') and privilege_type <> 'SELECT'),
  null, 'aucune suppression, aucune écriture de table entière, rien pour les joueurs');

-- Ouverture : une élection non dépouillée par ligue en activité.
create function pg_temp.open(league text) returns text language sql as $$
  select pg_temp.svc(format('insert into game.hegemon_elections (world_id, league_id, voting_opens_at, voting_closes_at, term_ends_at) '
    'values (%L, %L, now() + interval ''1 day'', now() + interval ''2 days'', now() + interval ''30 days'')',
    '01900000-0000-7000-8000-000000000001', pg_temp.id('l' || league)))
$$;
select throws_ok(pg_temp.open('L'), '23505', null, 'une ligue a une élection ouverte au plus');
select throws_ok(pg_temp.open('D'), '23514', 'a dissolved league elects no hegemon', 'une ligue dissoute n''élit personne');
select throws_ok(pg_temp.svc(format('insert into game.hegemon_elections (world_id, league_id, voting_opens_at, voting_closes_at, '
    'term_ends_at, tallied_at) values (%L, %L, now(), now() + interval ''1 day'', now() + interval ''2 days'', now())',
    '01900000-0000-7000-8000-000000000001', pg_temp.id('lD'))), '42501', null, 'le service n''ouvre pas une élection dépouillée');

select throws_ok(format('insert into game.hegemon_elections (world_id, league_id, voting_opens_at, voting_closes_at, term_ends_at, '
    'created_at) values (%L, %L, now(), now() + interval ''1 day'', now() + interval ''2 days'', now() - interval ''1 day'')',
    '01900000-0000-7000-8000-000000000001', pg_temp.id('lT')), '23001', 'a hegemon election opens now, untallied',
  'une élection ne s''ouvre que maintenant, même par le propriétaire');

-- Bulletins, à l'élection de L, ouverte.
select lives_ok(pg_temp.vote('L', '101', 'a', '103'), 'l''archonte en charge de Kallistè vote pour Elaia');
select throws_ok(pg_temp.vote('L', '101', 'a', '101'), '23505', null, 'une cité vote une fois');
select throws_ok(pg_temp.vote('L', '104', 'c', '101'), '23514', 'only the archon in office votes for the city',
  'une charge finie ne vote plus');
select throws_ok(pg_temp.vote('L', '104', 'e', '101'), '23514', 'only the archon in office votes for the city',
  'une charge quittée non plus');
select throws_ok(pg_temp.vote('L', '103', 'a', '101'), '23514', 'only the archon in office votes for the city',
  'l''archonte d''une cité ne vote pas pour une autre');
select throws_ok(pg_temp.vote('L', '104', 'cf', '101'), '23514', 'only the archon in office votes for the city', 'ni une à venir');
select throws_ok(pg_temp.vote('L', '105', 'd', '101'), '23514', 'only a member city votes', 'une cité sortie de la ligue ne vote plus');
select throws_ok(pg_temp.vote('L', '103', 'b', '105'), '23514', 'only a member city is chosen',
  'une cité sortie de la ligue n''est plus choisie');
select throws_ok(pg_temp.vote('N', '121', 'f', '121'), '23514', 'outside the voting period', 'un vote clos ne reçoit plus rien');
-- Course : le dépouillement d'une clôture rattrapée passe pendant qu'un bulletin, commencé avant la fin du vote, attend.
alter table game.hegemon_elections disable trigger hegemon_elections_guard;
update game.hegemon_elections set tallied_at = now(), ballots = 1, outcome = 'tie', hegemon_city_id = pg_temp.c('101') where id = pg_temp.id('hL');
select throws_ok(pg_temp.vote('L', '103', 'b', '103'), '23514', 'outside the voting period',
  'un bulletin qui a attendu le dépouillement est refusé');
update game.hegemon_elections set tallied_at = null, ballots = null, outcome = null, hegemon_city_id = null where id = pg_temp.id('hL');
-- Contrôles différés du dépouillement (migration 1010) joués ici : la table n'en garde aucun en attente.
set constraints all immediate;
set constraints all deferred;
alter table game.hegemon_elections enable trigger hegemon_elections_guard;
select lives_ok(pg_temp.vote('L', '103', 'b', '103'), 'Elaia vote pour elle-même');
select throws_ok(pg_temp.svc(format('insert into game.hegemon_ballots (election_id, world_id, city_id, office_id, candidate_city_id, cast_at) '
    'values (%L, %L, %L, %L, %L, now())', pg_temp.id('hL'), '01900000-0000-7000-8000-000000000001', pg_temp.c('104'),
    pg_temp.id('oa'), pg_temp.c('101'))), '42501', null, 'le service ne date pas un bulletin');
select throws_ok(format('insert into game.hegemon_ballots (election_id, world_id, city_id, office_id, candidate_city_id, cast_at) '
    'values (%L, %L, %L, %L, %L, now() - interval ''1 day'')', pg_temp.id('hL'), '01900000-0000-7000-8000-000000000001',
    pg_temp.c('104'), pg_temp.id('oa'), pg_temp.c('101')), '23001', 'a hegemon ballot is cast now', 'ni personne d''autre');
select throws_ok(format('update game.hegemon_ballots set candidate_city_id = %L where city_id = %L', pg_temp.c('101'), pg_temp.c('101')),
  '23001', 'a hegemon ballot is final', 'un bulletin est définitif, même pour le propriétaire');

-- Voix comptées à un instant : 122 et 105 pour 122, 121 pour 105 ; ni le bulletin de 124, partie, ni celui pour elle.
select is((select string_agg(right(city_id::text, 3) || ':' || votes, ' ' order by city_id) from game.hegemon_votes(pg_temp.id('hN'), now())),
  '105:1 122:2', 'seuls comptent les membres à l''instant du dépouillement, entrée à cet instant comprise');
select is((select string_agg(right(city_id::text, 3) || ':' || votes, ' ' order by city_id)
           from game.hegemon_votes(pg_temp.id('hN'), now() - interval '1 minute')),
  '121:1 122:1 124:1', 'une minute plus tôt, 124 était membre et 105 pas encore, ni pour voter ni pour être choisie');
select ok(not has_function_privilege('authenticated', 'game.hegemon_votes(uuid, timestamptz)', 'execute'),
  'un joueur ne compte pas les voix');

-- Dépouillement : une fois, après la fin du vote, avec l'issue que les bulletins donnent.
select throws_ok(pg_temp.tally('L', 2, 'tie', '101'), '23001', 'a hegemon election is tallied after its vote',
  'pas avant la fin du vote');
select throws_ok(pg_temp.tally('N', 5, 'elected', '122'), '23001', 'a hegemon tally follows its ballots',
  'les bulletins des cités parties ne comptent pas');
select throws_ok(pg_temp.tally('N', 3, 'tie', '121'), '23001', 'a hegemon tally follows its ballots',
  'la cité seule en tête est élue');
select throws_ok(pg_temp.tally('N', 3, 'elected', '121'), '23001', 'a hegemon tally follows its ballots',
  'et pas une autre');
select throws_ok(pg_temp.svc(format('update game.hegemon_elections set tallied_at = now(), ballots = 3, outcome = ''elected'', '
    'hegemon_city_id = %L, voting_closes_at = now() - interval ''2 hours'' where id = %L', pg_temp.c('122'), pg_temp.id('hN'))),
  '42501', null, 'le service ne touche pas au calendrier');
select throws_ok(format('update game.hegemon_elections set voting_closes_at = now() - interval ''2 hours'' where id = %L', pg_temp.id('hN')),
  '23001', 'a hegemon election calendar is immutable', 'ni personne d''autre');
select lives_ok(pg_temp.tally('N', 3, 'elected', '122'), 'Gamelia (122) est élue hégémon de N');
select throws_ok(pg_temp.tally('N', 3, 'elected', '122'), '23001', 'a hegemon election is tallied once, now',
  'une élection n''est dépouillée qu''une fois');
select throws_ok(pg_temp.tally('T', 2, 'elected', '126'), '23001', 'a hegemon tally follows its ballots',
  'une égalité n''élit pas la challengère');
select throws_ok(pg_temp.tally('T', 2, 'tie', '126'), '23001', 'a hegemon tally follows its ballots',
  'une égalité ne nomme pas une autre cité que l''hégémon du moment');
select lives_ok(pg_temp.tally('T', 2, 'tie', '125'), 'une égalité garde l''hégémon sortant');
select lives_ok(pg_temp.tally('Z', 0, 'tie', '127'), 'sans bulletin, l''hégémon reste');
select throws_ok(pg_temp.tally('D', 0, 'tie', '128'), '23001', 'a hegemon tally follows its ballots',
  'une ligue dissoute n''a plus d''hégémon');
select throws_ok(format('insert into game.hegemon_elections (world_id, league_id, voting_opens_at, voting_closes_at, term_ends_at, outcome) '
    'values (%L, %L, now(), now() + interval ''1 day'', now() + interval ''2 days'', ''tie'')', '01900000-0000-7000-8000-000000000001',
    pg_temp.id('lZ')), '23514', null, 'pas d''issue sans dépouillement');
select lives_ok(pg_temp.tally('D', 0, 'dissolved', null), 'une ligue dissoute : élection close sans hégémon');
select lives_ok(pg_temp.open('N'), 'N, dépouillée, ouvre l''élection suivante, dont le vote s''ouvre demain');
select throws_ok(pg_temp.vote('N', '121', 'f', '122'), '23514', 'outside the voting period', 'on n''y vote pas avant');

select * from finish();
rollback;
