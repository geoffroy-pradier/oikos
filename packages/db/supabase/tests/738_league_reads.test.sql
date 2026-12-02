begin;
select plan(16);

-- Lectures du trésor des ligues et du tarif préférentiel (6.5, 5.6, #738), migration 603. Monde de test : Kallistè (101)
-- fonde la ligue L, Elaia (103) en est membre, Ampelos (104) non. Alice a une maison métèque d'Elaia, Carole une
-- maison dans un second monde, Damien aucune. Le trésor de Kallistè reçoit 1 000 oboles et en verse 300 à L, par une
-- contribution dont les contrôles différés ne tournent pas (tout est annulé). La version en vigueur fixe la remise du
-- droit de port entre membres à 2 500 points de base. Halos (105) a quitté L ; la maison Kerykes est métèque de Halos.
insert into game.worlds (id, slug, name) values ('00000000-0000-7000-8000-0000007383f2', 'monde-deux-738', 'Monde deux');
insert into game.cities (id, world_id, slug, name)
values ('00000000-0000-7000-8000-0000007383c2', '00000000-0000-7000-8000-0000007383f2', 'kalliste', 'Kallistè');
insert into auth.users (id, email)
select ('00000000-0000-4000-8000-0000007383a' || n)::uuid, 'league-reads-' || n || '@example.test' from unnest(array['0', '1', '2', '3', '4']) n;
insert into game.houses (id, world_id, user_id, name, blazon) values
  ('00000000-0000-7000-8000-0000007383a1', '01900000-0000-7000-8000-000000000001', '00000000-0000-4000-8000-0000007383a1', 'Alcméonides', '{}'),
  ('00000000-0000-7000-8000-0000007383a2', '00000000-0000-7000-8000-0000007383f2', '00000000-0000-4000-8000-0000007383a2', 'Philaïdes', '{}'),
  ('00000000-0000-7000-8000-0000007383a3', '01900000-0000-7000-8000-000000000001', '00000000-0000-4000-8000-0000007383a3', 'Bouzyges', '{}'),
  ('00000000-0000-7000-8000-0000007383a4', '01900000-0000-7000-8000-000000000001', '00000000-0000-4000-8000-0000007383a4', 'Kerykes', '{}');
insert into game.citizenships (house_id, city_id, status) values
  ('00000000-0000-7000-8000-0000007383a1', '01900000-0000-7000-8000-000000000103', 'metic'),
  ('00000000-0000-7000-8000-0000007383a3', '01900000-0000-7000-8000-000000000104', 'metic'),
  ('00000000-0000-7000-8000-0000007383a4', '01900000-0000-7000-8000-000000000105', 'metic');
insert into config.versions (id, payload) values (md5('config-7383')::uuid,
  '{"clock": {"dailyCloseHour": 4, "timezone": "Europe/Paris", "seasonDays": 7}, "leagues": {"portDuesDiscountBps": 2500}}');
insert into config.activations (version_id, activate_at) values (md5('config-7383')::uuid, now());
alter table game.elections disable trigger elections_guard;
alter table game.offices disable trigger offices_guard;
insert into game.elections (id, world_id, city_id, office, candidacy_opens_at, voting_opens_at, voting_closes_at, term_ends_at, tallied_at)
values (md5('office-7383')::uuid, '01900000-0000-7000-8000-000000000001', '01900000-0000-7000-8000-000000000101', 'archon',
  now() - interval '8 days', now() - interval '4 days', now() - interval '1 day', now() + interval '27 days', now());
insert into game.offices (id, world_id, city_id, office, house_id, election_id, starts_at, ends_at)
select id, world_id, city_id, office, '00000000-0000-7000-8000-0000007383a1', id, voting_closes_at, term_ends_at
from game.elections where id = md5('office-7383')::uuid;
alter table game.elections enable trigger elections_guard;
alter table game.offices enable trigger offices_guard;
alter table game.decrees disable trigger decrees_guard;
insert into game.decrees (id, world_id, city_id, model, params, office_id, proposed_by, proposed_at, voting_closes_at,
  quorum_bps, status, tallied_at, electorate, votes_for, votes_against)
select md5('decree-7383-' || city)::uuid, '01900000-0000-7000-8000-000000000001', ('01900000-0000-7000-8000-000000000' || city)::uuid,
  'league_found', '{"name": "Ligue de Délos"}', md5('office-7383')::uuid, '00000000-0000-7000-8000-0000007383a1',
  now() - interval '6 days', now() - interval '4 days', 0, 'adopted', now() - interval '4 days', 0, 0, 0
from unnest(array['101', '103', '105']) city;
alter table game.decrees enable trigger decrees_guard;
insert into game.leagues (world_id, name, hegemon_city_id, founding_decree_id)
values ('01900000-0000-7000-8000-000000000001', 'Ligue de Délos', '01900000-0000-7000-8000-000000000101', md5('decree-7383-101')::uuid);
alter table game.league_members disable trigger league_members_guard, disable trigger league_members_hegemon_member;
insert into game.league_members (league_id, world_id, city_id, entry_decree_id)
select l.id, l.world_id, ('01900000-0000-7000-8000-000000000' || city)::uuid, md5('decree-7383-' || city)::uuid
from game.leagues l, unnest(array['101', '103', '105']) city where l.founding_decree_id = md5('decree-7383-101')::uuid;
update game.league_members set left_at = now(), exit_reason = 'left', exit_decree_id = md5('decree-7383-105')::uuid
where city_id = '01900000-0000-7000-8000-000000000105';
alter table game.league_members enable trigger league_members_guard, enable trigger league_members_hegemon_member;
create function pg_temp.league() returns uuid language sql as $$
  select id from game.leagues where founding_decree_id = md5('decree-7383-101')::uuid
$$;
create function pg_temp.treasury() returns uuid language sql as $$
  select id from game.accounts where kind = 'treasury' and not npc_purse and bank_id is null and league_id is null
    and city_id = '01900000-0000-7000-8000-000000000101'
$$;
with e as (insert into game.ledger_entries (world_id, kind) values ('01900000-0000-7000-8000-000000000001', 'test.fund') returning id)
insert into game.ledger_lines (entry_id, account_id, amount)
select e.id, v.account, v.amount from e, (values (pg_temp.treasury(), 1000::bigint),
  ((select id from game.accounts where world_id = '01900000-0000-7000-8000-000000000001' and system_key = 'faucet_npc_purchases'),
   -1000::bigint)) v (account, amount);
with e as (insert into game.ledger_entries (world_id, kind, meta) values ('01900000-0000-7000-8000-000000000001',
  'city.league_contribution', jsonb_build_object('leagueId', pg_temp.league())) returning id)
insert into game.ledger_lines (entry_id, account_id, amount)
select e.id, v.account, v.amount from e, (values (pg_temp.treasury(), -300::bigint),
  ((select id from game.accounts where league_id = pg_temp.league()), 300::bigint)) v (account, amount);
create temporary table fixture as select pg_temp.league() as league;
grant select on fixture to authenticated;

-- Droits : seuls les joueurs connectés calculent les comptes publics des ligues ; nul n'y écrit.
select is(
  (select string_agg(r.rolname || ':' || p.proname, ' ' order by r.rolname, p.proname) from pg_roles r
   cross join pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'game' and p.proname in ('league_treasuries', 'league_treasury_flows', 'city_league_rates_in_force')
     and has_function_privilege(r.oid, p.oid, 'execute') and not r.rolsuper
     and r.rolname in ('anon', 'authenticated', 'authenticator', 'oikos_service', 'service_role')),
  'authenticated:city_league_rates_in_force authenticated:league_treasuries authenticated:league_treasury_flows',
  'seuls les joueurs connectés calculent les comptes publics des ligues');
select is(
  (select string_agg(table_name || ':' || grantee || ':' || privilege_type, ' ' order by table_name, grantee, privilege_type)
   from information_schema.role_table_grants
   where table_schema = 'public' and table_name in ('league_treasury', 'league_treasury_flows')
     and grantee in ('anon', 'authenticated', 'oikos_service')),
  'league_treasury:authenticated:SELECT league_treasury_flows:authenticated:SELECT', 'et ne les lisent qu''en lecture');

-- Service : la remise du droit de port vaut pour une maison d'une autre cité membre, dans les ports de sa ligue. Chaque
-- lecture se fait au nom du service, et l'assertion au nom du propriétaire : le service n'exécute pas pgTAP.
create function pg_temp.as_service(query text) returns text language plpgsql as $$
declare
  seen text;
begin
  perform set_config('role', 'oikos_service', true);
  execute query into seen;
  perform set_config('role', 'none', true);
  return seen;
end $$;
create function pg_temp.discounts(house text, rules jsonb) returns text language sql as $$
  select pg_temp.as_service(format($q$select string_agg(right(city_id::text, 3) || ':' || port_dues_discount_bps, ' ' order by city_id)
    from game.city_rates('01900000-0000-7000-8000-000000000001', %L, %L)
    where right(city_id::text, 3) in ('101', '103', '104', '105')$q$, rules, ('00000000-0000-7000-8000-0000007383a' || house)::uuid))
$$;
select is(pg_temp.discounts('1', '{"leagues": {"portDuesDiscountBps": 2500}}'), '101:2500 103:0 104:0 105:0'::text,
  'la maison d''Alice, d''Elaia, a la remise à Kallistè, pas dans son propre port, ni à Ampelos, ni à Halos sortie de L');
select is(pg_temp.discounts('3', '{"leagues": {"portDuesDiscountBps": 2500}}'), '101:0 103:0 104:0 105:0'::text,
  'une maison d''Ampelos, hors de la ligue, ne l''a nulle part');
select is(pg_temp.discounts('4', '{"leagues": {"portDuesDiscountBps": 2500}}'), '101:0 103:0 104:0 105:0'::text,
  'une maison de Halos, sortie de la ligue, ne l''a plus nulle part');
select is(pg_temp.discounts('1', '{}'), '101:0 103:0 104:0 105:0'::text, 'sans section `leagues`, la remise est nulle');
select is(pg_temp.discounts('1', '{"leagues": {"portDuesDiscountBps": 20000}}'), '101:10000 103:0 104:0 105:0'::text,
  'au plus le droit entier');
select is(pg_temp.as_service($q$select count(*)::text from game.city_rates('01900000-0000-7000-8000-000000000001', '{}',
             '00000000-0000-7000-8000-0000007383a1') r
           join game.city_rates('01900000-0000-7000-8000-000000000001', '{}') s
             using (city_id, market_tax_rate_bps, port_dues_coefficient_bps)$q$),
  (select count(*)::text from game.cities where world_id = '01900000-0000-7000-8000-000000000001'),
  'les autres taux sont ceux de `game.city_rates`, cité par cité');

-- Alice lit le solde et les flux du trésor de L, la ligue et la remise de chaque cité ; un seul trésor par cité.
set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-0000007383a1", "role": "authenticated"}';
select is((select balance from public.league_treasury where league_id = (select league from fixture)), 300::bigint,
  'Alice lit le solde du trésor de L');
select is((select string_agg(nature || ':' || amount, ' ') from public.league_treasury_flows
           where league_id = (select league from fixture)), 'contribution:300', 'et ses flux, par nature');
select is((select count(*) || ':' || sum(balance) from public.city_treasury where city_id = '01900000-0000-7000-8000-000000000101'),
  '1:700', 'Kallistè n''a qu''un trésor public, sans celui de la ligue qu''elle a fondée');
select is((select sum(amount)::bigint from public.city_treasury_flows where city_id = '01900000-0000-7000-8000-000000000101'), 700::bigint,
  'et ses flux en font le solde');
select is((select string_agg(right(city_id::text, 3) || ':' || coalesce((league_id = (select league from fixture))::text, '-')
             || ':' || port_dues_discount_bps, ' ' order by city_id)
           from public.city_rates where right(city_id::text, 3) in ('101', '103', '104', '105')),
  '101:true:2500 103:true:2500 104:-:0 105:-:0',
  'la vue des taux dit la ligue en activité de chaque cité et la remise de son port entre membres ; Halos, sortie, n''en a plus');
select throws_ok($$insert into game.leagues (world_id, name, hegemon_city_id, founding_decree_id) values
  ('01900000-0000-7000-8000-000000000001', 'Ligue de Paros', '01900000-0000-7000-8000-000000000103', md5('decree-7383-103')::uuid)$$,
  '42501', null, 'Alice n''écrit rien');

-- Carole, d'un autre monde, et Damien, sans maison, ne lisent rien de L.
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-0000007383a2", "role": "authenticated"}';
select is((select count(*) from public.league_treasury) + (select count(*) from public.league_treasury_flows), 0::bigint,
  'Carole ne lit rien du trésor d''une ligue d''un autre monde');
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-0000007383a0", "role": "authenticated"}';
select is((select count(*) from public.league_treasury) + (select count(*) from public.league_treasury_flows), 0::bigint,
  'Damien, sans maison, rien non plus');
reset role;

select * from finish();
rollback;
