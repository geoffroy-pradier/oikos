begin;
select plan(28);

-- Jeu d'essai (ticket 875, partie b) : deux mondes, une cité chacun, sous le même nom. Alice a une maison dans le
-- premier, Carole dans le second ; Damien n'a pas de maison. Dans chaque cité : un jour du marché du travail, une
-- classe de population, un chandelier et un prix observé du blé, et un ordre de vente ouvert de la maison du monde.
-- Une version de configuration en vigueur fixe la taxe de marché. Chaque identifiant du jeu d'essai finit par le
-- chiffre de son monde (1 ou 2).
insert into game.worlds (id, slug, name) values
  ('00000000-0000-7000-8000-0000008750f1', 'monde-un-875b', 'Monde un'),
  ('00000000-0000-7000-8000-0000008750f2', 'monde-deux-875b', 'Monde deux');
insert into game.cities (id, world_id, slug, name)
select ('00000000-0000-7000-8000-0000008750c' || w)::uuid, ('00000000-0000-7000-8000-0000008750f' || w)::uuid, 'kalliste', 'Kallistè'
from unnest(array['1', '2']) w;
insert into auth.users (id, email)
select ('00000000-0000-4000-8000-0000008750a' || n)::uuid, 'market-875-' || n || '@example.test'
from unnest(array['0', '1', '2']) n;
insert into game.houses (id, world_id, user_id, name, blazon)
select ('00000000-0000-7000-8000-0000008750a' || w)::uuid, ('00000000-0000-7000-8000-0000008750f' || w)::uuid,
       ('00000000-0000-4000-8000-0000008750a' || w)::uuid, 'Alcméonides', '{}'
from unnest(array['1', '2']) w;
insert into config.versions (id, payload) values ('00000000-0000-7000-8000-0000008750cf', '{"marketTax": {"rateBps": 250}}');
insert into config.activations (version_id, activate_at) values ('00000000-0000-7000-8000-0000008750cf', now());
insert into game.labor_market (world_id, city_id, game_day, supply, employed, unhoused, wage_oboles, lodging_oboles)
select ('00000000-0000-7000-8000-0000008750f' || w)::uuid, ('00000000-0000-7000-8000-0000008750c' || w)::uuid, 20000, 8, 6, 1, 12, 5
from unnest(array['1', '2']) w;
insert into game.npc_population (world_id, city_id, class_id, population)
select ('00000000-0000-7000-8000-0000008750f' || w)::uuid, ('00000000-0000-7000-8000-0000008750c' || w)::uuid, 'citizens', 120
from unnest(array['1', '2']) w;
insert into game.price_candles (world_id, city_id, good_id, period_seconds, period_start, open, high, low, close, volume, turnover)
select ('00000000-0000-7000-8000-0000008750f' || w)::uuid, ('00000000-0000-7000-8000-0000008750c' || w)::uuid, 'wheat', 3600,
       '2026-11-30 00:00:00+00', 5, 6, 4, 5, 3, 15
from unnest(array['1', '2']) w;
insert into game.observed_prices (world_id, city_id, good_id, price, volume, window_seconds, observed_at)
select ('00000000-0000-7000-8000-0000008750f' || w)::uuid, ('00000000-0000-7000-8000-0000008750c' || w)::uuid, 'wheat', 5, 3, 3600, now()
from unnest(array['1', '2']) w;
-- Ordres posés sans réservation : seul le carnet agrégé est en cause ici.
alter table game.orders disable trigger user;
insert into game.orders (id, world_id, city_id, house_id, good_id, side, price, quantity, remaining)
select ('00000000-0000-7000-8000-0000008750d' || w)::uuid, ('00000000-0000-7000-8000-0000008750f' || w)::uuid,
       ('00000000-0000-7000-8000-0000008750c' || w)::uuid, ('00000000-0000-7000-8000-0000008750a' || w)::uuid, 'wheat', 'sell', 7, 4, 4
from unnest(array['1', '2']) w;
alter table game.orders enable trigger user;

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

-- Règles : restrictives, en lecture, pour les seuls joueurs connectés.
select is(
  (select string_agg(tablename || ':' || policyname || ':' || permissive || ':' || array_to_string(roles, ','), ' ' order by tablename)
   from pg_policies where schemaname = 'game' and policyname like '%_same_world'
     and tablename in ('labor_market', 'npc_population', 'price_candles', 'observed_prices')),
  'labor_market:labor_market_same_world:RESTRICTIVE:authenticated npc_population:npc_population_same_world:RESTRICTIVE:authenticated '
    || 'observed_prices:observed_prices_same_world:RESTRICTIVE:authenticated price_candles:price_candles_same_world:RESTRICTIVE:authenticated',
  'une règle restrictive du monde par table des marchés, du travail et de la population');

-- Le propriétaire voit les deux mondes : le jeu d'essai n'est pas vide.
select is(pg_temp.seen('select city_id from public.labor_market'), '1 2', 'le jeu d''essai a un marché du travail dans chaque monde');
select is(pg_temp.seen('select city_id from public.city_population'), '1 2', 'une population dans chaque monde');
select is(pg_temp.seen('select city_id from public.price_candles'), '1 2', 'un chandelier dans chaque monde');
select is(pg_temp.seen('select city_id from public.observed_prices'), '1 2', 'un prix observé dans chaque monde');
select is(pg_temp.seen($$select city_id from game.orders where status = 'open'$$), '1 2', 'un ordre ouvert dans chaque monde');

-- Visiteur anonyme : aucune lecture, comme avant.
set local role anon;
select throws_ok('select * from public.' || v, '42501', null, 'anon ne lit pas public.' || v)
from unnest(array['labor_market', 'city_population', 'price_candles', 'observed_prices', 'order_book', 'city_rates']) v;
reset role;

-- Alice : son monde, rien de l'autre.
select pg_temp.as_player('1');
select is(pg_temp.seen('select city_id from public.labor_market'), '1', 'Alice lit le marché du travail de son monde, et lui seul');
select is(pg_temp.seen('select city_id from public.city_population'), '1', 'la population de son monde');
select is(pg_temp.seen('select city_id from public.price_candles'), '1', 'les chandeliers de son monde');
select is(pg_temp.seen('select city_id from public.observed_prices'), '1', 'les prix observés de son monde');
select is(pg_temp.seen('select city_id from public.order_book'), '1', 'le carnet de son monde');
select is(pg_temp.seen('select city_id from public.city_rates'), '1', 'les taux de son monde');
select results_eq(
  $$select side, price, quantity, market_tax_rate_bps from public.order_book join public.city_rates using (city_id)$$,
  $$values ('sell'::text, 7::bigint, 4::bigint, 250)$$, 'le carnet et le taux de sa cité sont intacts');
select pg_temp.as_owner();

-- Carole, l'autre monde : la symétrique.
select pg_temp.as_player('2');
select is(pg_temp.seen('select city_id from public.labor_market'), '2', 'Carole lit le marché du travail de son monde');
select is(pg_temp.seen('select city_id from public.city_population'), '2', 'sa population');
select is(pg_temp.seen('select city_id from public.price_candles'), '2', 'ses chandeliers');
select is(pg_temp.seen('select city_id from public.observed_prices'), '2', 'ses prix observés');
select is(pg_temp.seen('select city_id from public.order_book'), '2', 'son carnet');
select is(pg_temp.seen('select city_id from public.city_rates'), '2', 'ses taux');
select pg_temp.as_owner();

-- Damien, connecté sans maison : rien.
select pg_temp.as_player('0');
select is(
  pg_temp.seen('select city_id from public.labor_market union all select city_id from public.city_population '
    || 'union all select city_id from public.price_candles union all select city_id from public.observed_prices '
    || 'union all select city_id from public.order_book union all select city_id from public.city_rates'),
  '', 'un compte sans maison ne lit rien des marchés des cités');
select pg_temp.as_owner();

-- Rejeu des migrations qui créent les règles permissives : les règles restrictives tiennent.
drop policy if exists labor_market_read on game.labor_market;
create policy labor_market_read on game.labor_market for select to authenticated using (true);
drop policy if exists npc_population_read on game.npc_population;
create policy npc_population_read on game.npc_population for select to authenticated using (true);
drop policy if exists price_candles_read on game.price_candles;
create policy price_candles_read on game.price_candles for select to authenticated using (true);
drop policy if exists observed_prices_read on game.observed_prices;
create policy observed_prices_read on game.observed_prices for select to authenticated using (true);
select pg_temp.as_player('1');
select is(
  pg_temp.seen('select city_id from public.labor_market union all select city_id from public.city_population '
    || 'union all select city_id from public.price_candles union all select city_id from public.observed_prices'),
  '1', 'après le rejeu des règles permissives, Alice ne lit que son monde');
select pg_temp.as_owner();

-- Le service lit toujours les deux mondes (compte sous `oikos_service`, assertion au propriétaire).
set local role oikos_service;
select set_config('oikos_test.service_875b',
  (select count(*) from game.labor_market l join game.price_candles p using (city_id)
   join game.observed_prices o using (city_id) join game.npc_population n using (city_id)
   where l.city_id::text like '00000000-0000-7000-8000-0000008750c_')::text, true);
reset role;
select is(current_setting('oikos_test.service_875b')::bigint, 2::bigint, 'le service lit les marchés des deux mondes');

select * from finish();
rollback;
