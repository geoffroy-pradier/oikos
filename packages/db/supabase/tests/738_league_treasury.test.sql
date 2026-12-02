begin;
select plan(21);

-- Trésor commun des ligues (6.5, #738), migration 600. Kallistè (101) fonde la ligue L par un décret posé adopté, garde
-- levée ; le service écrit la ligue sous sa garde, et la base ouvre son trésor.
insert into auth.users (id, email) values ('00000000-0000-4000-8000-0000007380aa', 'league-treasury-a@example.test');
insert into game.houses (id, world_id, user_id, name, blazon) values ('00000000-0000-7000-8000-0000007380a1',
  '01900000-0000-7000-8000-000000000001', '00000000-0000-4000-8000-0000007380aa', 'Alcméonides', '{}');
alter table game.elections disable trigger elections_guard;
alter table game.offices disable trigger offices_guard;
insert into game.elections (id, world_id, city_id, office, candidacy_opens_at, voting_opens_at, voting_closes_at, term_ends_at, tallied_at)
values (md5('office-738')::uuid, '01900000-0000-7000-8000-000000000001', '01900000-0000-7000-8000-000000000101', 'archon',
  now() - interval '8 days', now() - interval '4 days', now() - interval '1 day', now() + interval '27 days', now());
insert into game.offices (id, world_id, city_id, office, house_id, election_id, starts_at, ends_at)
select id, world_id, city_id, office, '00000000-0000-7000-8000-0000007380a1', id, voting_closes_at, term_ends_at
from game.elections where id = md5('office-738')::uuid;
alter table game.elections enable trigger elections_guard;
alter table game.offices enable trigger offices_guard;
alter table game.decrees disable trigger decrees_guard;
insert into game.decrees (id, world_id, city_id, model, params, office_id, proposed_by, proposed_at, voting_closes_at,
  quorum_bps, status, tallied_at, electorate, votes_for, votes_against)
values (md5('decree-738-f1')::uuid, '01900000-0000-7000-8000-000000000001', '01900000-0000-7000-8000-000000000101',
  'league_found', '{"name": "Ligue de Délos"}', md5('office-738')::uuid, '00000000-0000-7000-8000-0000007380a1',
  now() - interval '6 days', now() - interval '4 days', 0, 'adopted', now() - interval '4 days', 0, 0, 0);
alter table game.decrees enable trigger decrees_guard;

create function pg_temp.as_service(statement text) returns void language plpgsql as $$
begin
  perform set_config('role', 'oikos_service', true);
  execute statement;
  perform set_config('role', 'none', true);
end $$;
create function pg_temp.svc(statement text) returns text language sql as $$
  select format('select pg_temp.as_service(%L)', statement || '; set constraints all immediate')
$$;
create function pg_temp.league() returns uuid language sql as $$
  select id from game.leagues where founding_decree_id = md5('decree-738-f1')::uuid
$$;
create function pg_temp.treasury() returns uuid language sql as $$ select id from game.accounts where league_id = pg_temp.league() $$;
-- Écriture de `kind` (méta `meta`) : `amount` oboles d'un robinet au trésor de la ligue, ou du trésor au robinet si négatif.
create function pg_temp.post(kind text, amount bigint, meta jsonb) returns text language sql as $$
  select pg_temp.svc(format($f$with e as (insert into game.ledger_entries (world_id, kind, meta)
      values ('01900000-0000-7000-8000-000000000001', %L, %L) returning id)
    insert into game.ledger_lines (entry_id, account_id, amount)
    select e.id, v.account, v.amount from e, (values (%L::uuid, (%s)::bigint), (%L::uuid, -(%s)::bigint)) v (account, amount)$f$,
    kind, meta, pg_temp.treasury(), amount,
    (select id from game.accounts where world_id = '01900000-0000-7000-8000-000000000001' and system_key = 'faucet_npc_purchases'),
    amount))
$$;
create function pg_temp.refused() returns text language sql as $$
  select format('the treasury of league %s receives only contributions and pays only its dissolution', pg_temp.league())
$$;

-- Ouverture : à la fondation, par la base, dans la cité fondatrice, à zéro, jamais débiteur.
select lives_ok(pg_temp.svc(format('insert into game.leagues (world_id, name, hegemon_city_id, founding_decree_id) values (%L, %L, %L, %L); '
  'insert into game.league_members (league_id, world_id, city_id, entry_decree_id) '
  'select id, world_id, hegemon_city_id, founding_decree_id from game.leagues where founding_decree_id = %L',
  '01900000-0000-7000-8000-000000000001', 'Ligue de Délos', '01900000-0000-7000-8000-000000000101', md5('decree-738-f1')::uuid,
  md5('decree-738-f1')::uuid)), 'Kallistè fonde la ligue de Délos, et en est membre');
select is((select kind || ':' || city_id || ':' || balance || ':' || allow_negative || ':' || npc_purse || ':' || (bank_id is null)
           from game.accounts where league_id = pg_temp.league()),
  'treasury:01900000-0000-7000-8000-000000000101:0:false:false:true', 'son trésor est ouvert, dans sa cité fondatrice, vide');
select is((select count(*) from game.accounts where kind = 'treasury' and not npc_purse and bank_id is null and league_id is null
             and city_id = '01900000-0000-7000-8000-000000000101'), 1::bigint, 'Kallistè garde un seul trésor de cité');
select throws_ok($$insert into game.accounts (world_id, kind, city_id) values
  ('01900000-0000-7000-8000-000000000001', 'treasury', '01900000-0000-7000-8000-000000000101')$$, '23505', null,
  'et n''en a pas de second, même pour son propriétaire');
select throws_ok(format($$insert into game.accounts (world_id, kind, city_id, league_id) values
  ('01900000-0000-7000-8000-000000000001', 'treasury', '01900000-0000-7000-8000-000000000103', %L)$$, pg_temp.league()), '23505', null,
  'une ligue n''a qu''un trésor');
select throws_ok(format($$insert into game.accounts (world_id, kind, house_id, league_id) values
  ('01900000-0000-7000-8000-000000000001', 'house', '00000000-0000-7000-8000-0000007380a1', %L)$$, pg_temp.league()), '23514', null,
  'une trésorerie de maison n''est pas un trésor de ligue');

-- Le service ne le voit, ne l'ouvre ni ne le change : il le verrouille par sa fonction.
select lives_ok(pg_temp.svc('create temporary table seen as select id, league_id from game.accounts'), 'le service lit les comptes');
select is((select count(*) filter (where league_id is not null) from seen), 0::bigint, 'sans y voir de trésor de ligue');
select lives_ok(pg_temp.svc(format('create temporary table locked as select * from game.lock_league_treasury(%L)', pg_temp.league())),
  'il le verrouille par `game.lock_league_treasury`');
select is((select account_id from locked), pg_temp.treasury(), 'qui le lui rend');
select lives_ok(pg_temp.svc('create temporary table vaults as select * from game.league_vaults()'),
  'il lit les trésors des ligues par `game.league_vaults`, pour la masse monétaire');
select is((select account_id || ':' || balance from vaults where league_id = pg_temp.league()), pg_temp.treasury() || ':0',
  'dont celui de la ligue de Délos');

select throws_ok(pg_temp.svc(format('insert into game.accounts (world_id, kind, city_id, league_id) values (%L, %L, %L, %L)',
  '01900000-0000-7000-8000-000000000001', 'treasury', '01900000-0000-7000-8000-000000000103', md5('other')::uuid)), '42501', null,
  'le service n''ouvre pas de trésor de ligue');
select throws_ok(format('update game.accounts set league_id = null where id = %L', pg_temp.treasury()), '23001',
  'account identity is immutable', 'sa ligue fait partie de son identité');

-- Mouvements : ni crédit hors d'une contribution qui nomme la ligue, ni débit hors de sa dissolution.
select throws_ok(pg_temp.post('test.grant', 100, '{}'), '23514', pg_temp.refused(), 'pas de crédit hors d''une contribution');
select throws_ok(pg_temp.post('city.league_contribution', 100, jsonb_build_object('leagueId', md5('other')::uuid)), '23514',
  pg_temp.refused(), 'ni d''une contribution qui nomme une autre ligue');
select throws_ok(pg_temp.post('city.league_contribution', -100, jsonb_build_object('leagueId', pg_temp.league())), '23514',
  pg_temp.refused(), 'une contribution ne le débite pas');
select throws_ok(pg_temp.post('league.dissolution', 100, jsonb_build_object('leagueId', pg_temp.league())), '23514',
  pg_temp.refused(), 'une dissolution ne le crédite pas');
select is((select balance from game.accounts where id = pg_temp.treasury()), 0::bigint, 'rien n''y est entré');

-- Comptes publics des cités : le trésor de la ligue n'est pas un second trésor de Kallistè.
set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-0000007380aa", "role": "authenticated"}';
select is((select count(*) from public.city_treasury where city_id = '01900000-0000-7000-8000-000000000101'), 1::bigint,
  'un joueur lit un seul trésor de Kallistè');
select is((select count(*) from public.city_treasury), (select count(*) from public.cities), 'un par cité de son monde');
reset role;

select * from finish();
rollback;
