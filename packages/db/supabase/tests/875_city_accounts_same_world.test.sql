begin;
select plan(25);

-- Jeu d'essai (ticket 875, partie c) : deux mondes, une cité chacun, sous le même nom, qui a son trésor dès sa
-- création. Alice a une maison dans le premier, Carole dans le second ; Damien n'a pas de maison. Dans chaque cité :
-- le trésor reçoit 3 oboles du robinet de son monde, la cité vend encore un bien, et la maison du monde en offre un
-- autre à 5 000 oboles. La configuration en vigueur donne Athéna pour protectrice à la cité. Chaque identifiant du
-- jeu d'essai finit par le chiffre de son monde (1 ou 2). Les contrôles différés ne tournent pas : tout est annulé.
insert into game.worlds (id, slug, name) values
  ('00000000-0000-7000-8000-0000008750f1', 'monde-un-875c', 'Monde un'),
  ('00000000-0000-7000-8000-0000008750f2', 'monde-deux-875c', 'Monde deux');
insert into game.cities (id, world_id, slug, name)
select ('00000000-0000-7000-8000-0000008750c' || w)::uuid, ('00000000-0000-7000-8000-0000008750f' || w)::uuid, 'kalliste', 'Kallistè'
from unnest(array['1', '2']) w;
insert into auth.users (id, email)
select ('00000000-0000-4000-8000-0000008750a' || n)::uuid, 'accounts-875-' || n || '@example.test'
from unnest(array['0', '1', '2']) n;
insert into game.houses (id, world_id, user_id, name, blazon)
select ('00000000-0000-7000-8000-0000008750a' || w)::uuid, ('00000000-0000-7000-8000-0000008750f' || w)::uuid,
       ('00000000-0000-4000-8000-0000008750a' || w)::uuid, 'Alcméonides', '{}'
from unnest(array['1', '2']) w;
insert into config.versions (id, payload) values ('00000000-0000-7000-8000-0000008750cf',
  '{"clock": {"dailyCloseHour": 4, "timezone": "Europe/Paris", "seasonDays": 7},
    "cities": [{"id": "kalliste", "patronGodId": "athena"}], "gods": [{"id": "athena", "cityCharisWeightBps": 10000}]}');
insert into config.activations (version_id, activate_at) values ('00000000-0000-7000-8000-0000008750cf', now());
-- Trois oboles du robinet des achats des PNJ du monde au trésor de sa cité.
create function pg_temp.credit(w text) returns void language plpgsql as $$
declare
  entry_id uuid;
begin
  insert into game.ledger_entries (world_id, kind) values (('00000000-0000-7000-8000-0000008750f' || w)::uuid, 'test.other')
    returning ledger_entries.id into entry_id;
  insert into game.ledger_lines (entry_id, account_id, amount)
  select entry_id, a.id, case when a.kind = 'treasury' then 3 else -3 end from game.accounts a
  where a.world_id = ('00000000-0000-7000-8000-0000008750f' || w)::uuid
    and ((a.kind = 'treasury' and not a.npc_purse and a.bank_id is null) or a.system_key = 'faucet_npc_purchases')
  order by a.kind = 'treasury' desc;
end $$;
select pg_temp.credit('1'), pg_temp.credit('2');
-- Biens posés sous garde levée, la vente comme l'acquisition, puis le contrôle différé de l'usure tranché tout de suite
-- (sans jour d'usure, il passe) pour remettre les gardes.
alter table game.properties disable trigger properties_guard;
alter table game.property_listings disable trigger property_listings_guard;
insert into game.properties (id, world_id, city_id, size_id, lot, owner_house_id, acquired_at)
select ('00000000-0000-7000-8000-000000875' || k || 'b' || w)::uuid, ('00000000-0000-7000-8000-0000008750f' || w)::uuid,
       ('00000000-0000-7000-8000-0000008750c' || w)::uuid, 'townhouse', 8750 + k::integer * 10 + w::integer,
       case when k = '1' then ('00000000-0000-7000-8000-0000008750a' || w)::uuid end, case when k = '1' then now() end
from unnest(array['1', '2']) w, unnest(array['0', '1']) k;
insert into game.property_listings (id, world_id, property_id, house_id, kind, price_oboles)
select ('00000000-0000-7000-8000-0000008751e' || w)::uuid, ('00000000-0000-7000-8000-0000008750f' || w)::uuid,
       ('00000000-0000-7000-8000-0000008751b' || w)::uuid, ('00000000-0000-7000-8000-0000008750a' || w)::uuid, 'sale', 5000
from unnest(array['1', '2']) w;
set constraints game.properties_worn_on_close immediate;
alter table game.properties enable trigger properties_guard;
alter table game.property_listings enable trigger property_listings_guard;

create function pg_temp.as_player(account text) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims',
    format('{"sub": "00000000-0000-4000-8000-0000008750a%s", "role": "authenticated"}', account), true);
end $$;
create function pg_temp.as_owner() returns void language plpgsql as $$
begin
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
end $$;
-- Mondes (1, 2) des lignes du jeu d'essai que rend une requête d'une colonne d'identifiants, lue sous le rôle courant.
create function pg_temp.seen(query text) returns text language plpgsql as $$
declare
  worlds text;
begin
  execute format($q$select coalesce(string_agg(distinct right(x::text, 1), ' '), '')
                    from (%s) s (x) where x::text like '00000000-0000-7000-8000-00000087%%'$q$, query)
    into worlds;
  return worlds;
end $$;
grant execute on function pg_temp.as_owner(), pg_temp.seen(text) to authenticated;

-- Le jeu d'essai a, dans chaque monde, un trésor crédité, un bien de la cité et une offre ouverte.
select is(pg_temp.seen($$select a.city_id from game.accounts a join game.ledger_lines l on l.account_id = a.id
  where a.kind = 'treasury' and not a.npc_purse and a.bank_id is null$$), '1 2', 'un trésor crédité dans chaque monde');
select is(pg_temp.seen('select city_id from game.properties where owner_house_id is null'), '1 2', 'un bien de la cité dans chaque monde');
select is(pg_temp.seen('select p.city_id from game.property_listings o join game.properties p on p.id = o.property_id where o.closed_at is null'),
  '1 2', 'une offre ouverte dans chaque monde');

-- Droits redonnés comme à l'origine : seuls les joueurs connectés exécutent les six fonctions.
select is(
  (select string_agg(r.rolname || ':' || p.proname, ' ' order by p.proname, r.rolname) from pg_roles r
   cross join pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'game' and has_function_privilege(r.oid, p.oid, 'execute')
     and p.proname in ('city_treasuries', 'city_treasury_flows', 'city_charis', 'city_properties', 'property_offers', 'property_offers_upkeep')
     and r.rolname in ('anon', 'authenticated', 'authenticator', 'oikos_service', 'service_role')),
  'authenticated:city_charis authenticated:city_properties authenticated:city_treasuries authenticated:city_treasury_flows '
    || 'authenticated:property_offers authenticated:property_offers_upkeep',
  'seuls les joueurs connectés exécutent les fonctions du trésor, de la Charis et du parc');

-- Visiteur anonyme : aucune lecture, comme avant.
set local role anon;
select throws_ok('select * from public.' || v, '42501', null, 'anon ne lit pas public.' || v)
from unnest(array['city_treasury', 'city_treasury_flows', 'city_charis', 'city_properties', 'property_offers',
                  'property_offers_upkeep']) v;
reset role;

-- Alice : son monde, rien de l'autre.
select pg_temp.as_player('1');
select is(pg_temp.seen('select city_id from public.city_treasury'), '1', 'Alice lit le trésor de son monde, et lui seul');
select is(pg_temp.seen('select city_id from public.city_treasury_flows'), '1', 'les flux du trésor de son monde');
select is(pg_temp.seen('select city_id from public.city_charis'), '1', 'la Charis des cités de son monde');
select is(pg_temp.seen('select city_id from public.city_properties'), '1', 'le parc des cités de son monde');
select is(pg_temp.seen('select city_id from public.property_offers'), '1', 'les offres de son monde');
select is(pg_temp.seen('select city_id from public.property_offers_upkeep'), '1', 'les offres de son monde, avec l''entretien');
select results_eq(
  $$select t.balance, f.nature, f.amount from public.city_treasury t join public.city_treasury_flows f using (city_id)
    where city_id = '00000000-0000-7000-8000-0000008750c1'$$,
  $$values (3::bigint, 'other'::text, 3::bigint)$$, 'le solde et le flux du trésor de sa cité sont intacts');
select results_eq(
  $$select c.god_id, c.charis, o.price_oboles, p.for_sale from public.city_charis c join public.property_offers o using (city_id)
    join public.city_properties p on p.id = o.property_id$$,
  $$values ('athena'::text, 0::bigint, 5000::bigint, false)$$, 'la Charis et l''offre de sa cité sont intactes');
select pg_temp.as_owner();

-- Carole, l'autre monde : la symétrique.
select pg_temp.as_player('2');
select is(pg_temp.seen('select city_id from public.city_treasury'), '2', 'Carole lit le trésor de son monde');
select is(pg_temp.seen('select city_id from public.city_treasury_flows'), '2', 'ses flux du trésor');
select is(pg_temp.seen('select city_id from public.city_charis'), '2', 'sa Charis');
select is(pg_temp.seen('select city_id from public.city_properties'), '2', 'son parc');
select is(pg_temp.seen('select city_id from public.property_offers'), '2', 'ses offres');
select is(pg_temp.seen('select city_id from public.property_offers_upkeep'), '2', 'ses offres, avec l''entretien');
select pg_temp.as_owner();

-- Damien, connecté sans maison : rien.
select pg_temp.as_player('0');
select is(
  pg_temp.seen('select city_id from public.city_treasury union all select city_id from public.city_treasury_flows '
    || 'union all select city_id from public.city_charis union all select city_id from public.city_properties '
    || 'union all select city_id from public.property_offers union all select city_id from public.property_offers_upkeep'),
  '', 'un compte sans maison ne lit rien du trésor, de la Charis ni du parc des cités');
select pg_temp.as_owner();

select * from finish();
rollback;
