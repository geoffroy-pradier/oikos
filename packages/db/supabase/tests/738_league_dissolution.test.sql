begin;
select plan(20);

-- Trésor d'une ligue dissoute (6.5, #738), migration 602. Ligues posées par le propriétaire, membres et sorties garde
-- levée ; chaque trésor de ligue reçoit d'un robinet, garde des trésors de ligue levée, ce qu'une contribution y aurait
-- versé. L : Kallistè (101, hégémon), Elaia (103), Ampelos (104), 1 001 oboles. N : Dikaia (121, hégémon), Gamelia (122),
-- Delphis (123), Agrotera (124), 1 001 oboles. P : Phrourion (125) seule, 7 oboles. Q : Myrrhine (126) seule, vide.
-- R : Chalkeia (127, hégémon), Emporion (128), Halos (105), 1 001 oboles.
insert into auth.users (id, email) values ('00000000-0000-4000-8000-0000007382aa', 'league-dissolution-a@example.test');
insert into game.houses (id, world_id, user_id, name, blazon) values ('00000000-0000-7000-8000-0000007382a1',
  '01900000-0000-7000-8000-000000000001', '00000000-0000-4000-8000-0000007382aa', 'Alcméonides', '{}');
alter table game.elections disable trigger elections_guard;
alter table game.offices disable trigger offices_guard;
insert into game.elections (id, world_id, city_id, office, candidacy_opens_at, voting_opens_at, voting_closes_at, term_ends_at, tallied_at)
values (md5('office-7382')::uuid, '01900000-0000-7000-8000-000000000001', '01900000-0000-7000-8000-000000000101', 'archon',
  now() - interval '8 days', now() - interval '4 days', now() - interval '1 day', now() + interval '27 days', now());
insert into game.offices (id, world_id, city_id, office, house_id, election_id, starts_at, ends_at)
select id, world_id, city_id, office, '00000000-0000-7000-8000-0000007382a1', id, voting_closes_at, term_ends_at
from game.elections where id = md5('office-7382')::uuid;
alter table game.elections enable trigger elections_guard;
alter table game.offices enable trigger offices_guard;

create function pg_temp.d(key text) returns uuid language sql as $$ select md5('decree-7382-' || key)::uuid $$;
create function pg_temp.c(key text) returns uuid language sql as $$ select ('01900000-0000-7000-8000-000000000' || key)::uuid $$;
create function pg_temp.l(key text) returns uuid language sql as $$
  select id from game.leagues where founding_decree_id = pg_temp.d(key)
$$;
create function pg_temp.decree(key text, city text, model text, params jsonb) returns void language plpgsql as $$
begin
  alter table game.decrees disable trigger decrees_guard;
  insert into game.decrees (id, world_id, city_id, model, params, office_id, proposed_by, proposed_at, voting_closes_at,
    quorum_bps, status, tallied_at, electorate, votes_for, votes_against)
  values (pg_temp.d(key), '01900000-0000-7000-8000-000000000001', pg_temp.c(city), model, params, md5('office-7382')::uuid,
    '00000000-0000-7000-8000-0000007382a1', now() - interval '6 days', now() - interval '4 days', 0, 'adopted',
    now() - interval '4 days', 0, 0, 0);
  alter table game.decrees enable trigger decrees_guard;
end $$;
select pg_temp.decree(name, city, 'league_found', jsonb_build_object('name', 'Ligue ' || name)), pg_temp.decree(name || city, city, 'league_leave', '{}')
from (values ('L', '101'), ('N', '121'), ('P', '125'), ('Q', '126'), ('R', '127')) v (name, city);
insert into game.leagues (world_id, name, hegemon_city_id, founding_decree_id)
select '01900000-0000-7000-8000-000000000001', 'Ligue ' || name, pg_temp.c(city), pg_temp.d(name)
from (values ('L', '101'), ('N', '121'), ('P', '125'), ('Q', '126'), ('R', '127')) v (name, city);
alter table game.league_members disable trigger league_members_guard;
select pg_temp.decree(name || city, city, 'league_leave', '{}') from (values ('L', '103'), ('L', '104'), ('N', '122'), ('N', '123'), ('N', '124'),
  ('R', '128'), ('R', '105')) v (name, city);
insert into game.league_members (league_id, world_id, city_id, entry_decree_id)
select pg_temp.l(name), '01900000-0000-7000-8000-000000000001', pg_temp.c(city), pg_temp.d(name || city)
from (values ('L', '101'), ('L', '103'), ('L', '104'), ('N', '121'), ('N', '122'), ('N', '123'), ('N', '124'), ('P', '125'),
             ('Q', '126'), ('R', '127'), ('R', '128'), ('R', '105')) v (name, city);
alter table game.ledger_lines disable trigger ledger_lines_league_treasury;
with e as (insert into game.ledger_entries (world_id, kind) values ('01900000-0000-7000-8000-000000000001', 'test.league') returning id)
insert into game.ledger_lines (entry_id, account_id, amount)
select e.id, a.id, case when a.league_id is null then -3010 when a.league_id = pg_temp.l('P') then 7 else 1001 end
from e, game.accounts a
where a.league_id in (pg_temp.l('L'), pg_temp.l('N'), pg_temp.l('P'), pg_temp.l('R'))
   or (a.world_id = '01900000-0000-7000-8000-000000000001' and a.system_key = 'faucet_npc_purchases');
set constraints all immediate;
set constraints all deferred;
alter table game.ledger_lines enable trigger ledger_lines_league_treasury;

create function pg_temp.as_service(statement text) returns void language plpgsql as $$
begin
  perform set_config('role', 'oikos_service', true);
  execute statement;
  perform set_config('role', 'none', true);
end $$;
-- Au nom du propriétaire, que la garde des robinets ne tient pas (migration 6200) : la garde essayée refuse seule.
create function pg_temp.as_owner(statement text) returns void language plpgsql as $$ begin execute statement; end $$;
create function pg_temp.check(statement text, runner text = 'as_service') returns text language sql as $$
  select format('select pg_temp.%s(%L)', runner, 'set constraints all deferred; ' || statement || ' set constraints all immediate')
$$;
create function pg_temp.treasury(city text) returns uuid language sql as $$
  select id from game.accounts where kind = 'treasury' and not npc_purse and bank_id is null and league_id is null
    and city_id = pg_temp.c(city)
$$;
-- Sorties : `left` pour une cité qui part, `dissolved` pour une cité que la dissolution fait sortir.
create function pg_temp.exit(name text, city text, reason text) returns text language sql as $$
  select format('update game.league_members set left_at = now(), exit_reason = %L, exit_decree_id = %L where city_id = %L;',
    reason, case reason when 'left' then pg_temp.d(name || city) end, pg_temp.c(city))
$$;
create function pg_temp.dissolve(name text) returns text language sql as $$
  select format('update game.leagues set dissolved_at = now() where id = %L;', pg_temp.l(name))
$$;
-- Écriture de dissolution de la ligue `name` : son trésor débité de la somme des parts, chaque part (cité, montant).
create function pg_temp.share(name text, parts text[]) returns text language sql as $$
  select format($f$with e as (insert into game.ledger_entries (world_id, kind, meta)
      values ('01900000-0000-7000-8000-000000000001', 'league.dissolution', %L) returning id)
    insert into game.ledger_lines (entry_id, account_id, amount)
    select e.id, v.account, v.amount from e, (values (%L::uuid, -%s::bigint)%s) v (account, amount);$f$,
    jsonb_build_object('leagueId', pg_temp.l(name)), (select id from game.accounts where league_id = pg_temp.l(name)),
    (select sum(split_part(p, ':', 2)::bigint) from unnest(parts) p),
    (select string_agg(format(', (%L::uuid, %s::bigint)', pg_temp.treasury(split_part(p, ':', 1)), split_part(p, ':', 2)), '')
     from unnest(parts) p))
$$;
create function pg_temp.balance(account uuid) returns bigint language sql as $$ select balance from game.accounts where id = account $$;
create function pg_temp.refused() returns text language sql as $$
  select 'a dissolved league shares its treasury out among its last cities, the rest to its hegemon'
$$;

-- Une cité qui part ne reprend rien : une ligue en activité ne verse pas son trésor.
select lives_ok(pg_temp.check(pg_temp.exit('L', '104', 'left')), 'Ampelos quitte la ligue L');
select throws_ok(pg_temp.check(pg_temp.share('L', array['104:1001'])), '23514', pg_temp.refused(), 'sans rien reprendre');
select throws_ok(pg_temp.check(pg_temp.share('L', array['101:1001'])), '23514', pg_temp.refused(),
  'une ligue en activité ne verse pas son trésor, même à son hégémon');

-- L, réduite à Kallistè par le départ d'Elaia, se dissout : Kallistè, sa dernière cité, reçoit tout.
create function pg_temp.dissolve_l() returns text language sql as $$
  select pg_temp.exit('L', '103', 'left') || pg_temp.exit('L', '101', 'dissolved') || pg_temp.dissolve('L')
$$;
select throws_ok(pg_temp.check(pg_temp.dissolve_l()), '23514', 'a dissolved league pays out its whole treasury',
  'pas de dissolution qui garde le trésor');
select throws_ok(pg_temp.check(pg_temp.dissolve_l() || pg_temp.share('L', array['103:1001'])), '23514', pg_temp.refused(),
  'la cité dont le départ dissout la ligue ne reprend rien');
select throws_ok(pg_temp.check(pg_temp.dissolve_l() || pg_temp.share('L', array['101:1000'])), '23514',
  'a dissolved league pays out its whole treasury', 'ni une dissolution qui verse une partie');
select throws_ok(pg_temp.check(pg_temp.dissolve_l() || pg_temp.share('L', array['101:1002'])), '23514',
  'new row for relation "accounts" violates check constraint "accounts_no_overdraft"', 'le trésor n''est jamais débiteur');
-- Écriture de dissolution de L aux lignes données (compte, montant) : forme seule en défaut.
create function pg_temp.lines_l(lines text) returns text language sql as $$
  select format($f$with e as (insert into game.ledger_entries (world_id, kind, meta)
      values ('01900000-0000-7000-8000-000000000001', 'league.dissolution', %L) returning id)
    insert into game.ledger_lines (entry_id, account_id, amount)
    select e.id, v.account, v.amount from e, (values %s) v (account, amount);$f$,
    jsonb_build_object('leagueId', pg_temp.l('L')), lines)
$$;
create function pg_temp.line(account uuid, amount bigint) returns text language sql as $$
  select format('(%L::uuid, %s::bigint)', account, amount)
$$;
create function pg_temp.system(key text) returns uuid language sql as $$
  select id from game.accounts where world_id = '01900000-0000-7000-8000-000000000001' and system_key = key
$$;
select throws_ok(pg_temp.check(pg_temp.dissolve_l() || pg_temp.lines_l(concat_ws(', ',
    pg_temp.line((select id from game.accounts where league_id = pg_temp.l('L')), -1000),
    pg_temp.line((select id from game.accounts where league_id = pg_temp.l('L')), -1),
    pg_temp.line(pg_temp.treasury('101'), 1001)))), '23514', pg_temp.refused(),
  'une seule ligne sur le trésor de la ligue');
select throws_ok(pg_temp.check(pg_temp.dissolve_l() || pg_temp.lines_l(concat_ws(', ',
    pg_temp.line((select id from game.accounts where league_id = pg_temp.l('L')), -1001),
    pg_temp.line(pg_temp.treasury('101'), 1001),
    pg_temp.line(pg_temp.system('sink_public_works'), 5), pg_temp.line(pg_temp.system('faucet_npc_purchases'), -5))), 'as_owner'),
  '23514', pg_temp.refused(), 'aucune autre ligne que le trésor de la ligue et les parts des cités');
select lives_ok(pg_temp.check(pg_temp.dissolve_l() || pg_temp.share('L', array['101:1001'])), 'L dissoute verse 1 001 oboles à Kallistè');
select is(array[pg_temp.balance((select id from game.accounts where league_id = pg_temp.l('L'))), pg_temp.balance(pg_temp.treasury('101')),
  pg_temp.balance(pg_temp.treasury('103')), pg_temp.balance(pg_temp.treasury('104'))], array[0, 1001, 0, 0]::bigint[],
  'trésor de L vide, rien pour les cités parties');
select throws_ok(pg_temp.check(pg_temp.share('L', array['101:1'])), '23505', null, 'une ligue ne verse son trésor qu''une fois');

-- N : trois cités sorties par la dissolution, l'hégémon parmi elles, et une qui part au même instant.
select throws_ok(pg_temp.check(pg_temp.exit('N', '124', 'left') || pg_temp.exit('N', '121', 'dissolved') || pg_temp.exit('N', '122', 'dissolved')
  || pg_temp.exit('N', '123', 'dissolved') || pg_temp.dissolve('N') || pg_temp.share('N', array['121:334', '122:334', '123:333'])),
  '23514', pg_temp.refused(), 'les parts sont égales à l''obole inférieure, le reste à l''hégémon seul');
select lives_ok(pg_temp.check(pg_temp.exit('N', '124', 'left') || pg_temp.exit('N', '121', 'dissolved') || pg_temp.exit('N', '122', 'dissolved')
  || pg_temp.exit('N', '123', 'dissolved') || pg_temp.dissolve('N') || pg_temp.share('N', array['121:335', '122:333', '123:333'])),
  '1 001 oboles : 333 à chacune, 2 de reste à Dikaia, hégémon');

-- R : l'hégémon part et dissout la ligue ; le reste va à Halos, la première des dernières cités par identifiant.
create function pg_temp.dissolve_r() returns text language sql as $$
  select pg_temp.exit('R', '127', 'left') || pg_temp.exit('R', '128', 'dissolved') || pg_temp.exit('R', '105', 'dissolved')
    || pg_temp.dissolve('R')
$$;
select throws_ok(pg_temp.check(pg_temp.dissolve_r() || pg_temp.share('R', array['127:1', '128:500', '105:500'])), '23514',
  pg_temp.refused(), 'le reste ne va jamais à une cité partie, même hégémon');
select lives_ok(pg_temp.check(pg_temp.dissolve_r() || pg_temp.share('R', array['105:501', '128:500'])),
  '1 001 oboles : 500 à chacune, 1 de reste à Halos');

-- P : la fondatrice seule s'en va, la ligue se dissout sans dernière cité ; tout revient à l'hégémon.
select lives_ok(pg_temp.check(pg_temp.exit('P', '125', 'left') || pg_temp.dissolve('P') || pg_temp.share('P', array['125:7'])),
  'Phrourion, fondatrice seule, reprend les 7 oboles de P');
-- Q : un trésor vide n'a pas d'écriture.
select lives_ok(pg_temp.check(pg_temp.exit('Q', '126', 'left') || pg_temp.dissolve('Q')), 'Q, vide, se dissout sans écriture');
select is((select array_agg(balance order by league_id) from game.accounts where league_id is not null), array[0, 0, 0, 0, 0]::bigint[],
  'tous les trésors des ligues dissoutes sont vides');
select is((select count(*) from game.account_balance_check where not ok), 0::bigint, 'solde = cumul des lignes pour tous les comptes');

select * from finish();
rollback;
