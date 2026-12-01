-- Marchés, travail et population des cités lisibles du seul monde du joueur (docs/specs/12-modele-donnees.md ;
-- ticket 875, partie b). Les règles `labor_market_read`, `npc_population_read`, `price_candles_read` et
-- `observed_prices_read` (`using (true)`) laissaient un joueur connecté lire, par `public.labor_market`,
-- `city_population`, `price_candles` et `observed_prices`, les cités de tous les mondes ; `game.order_book()` et
-- `game.city_rates_in_force()`, exécutées au nom du propriétaire, rendaient le carnet et les taux de toutes les cités.
--
-- Même forme que la partie a (migration 20261201000200) et que `houses_same_world` (#857) : une règle restrictive
-- par table, que le rejeu des migrations qui créent les règles permissives ne touche pas ; les deux fonctions
-- filtrent elles-mêmes sur `game.current_world_ids()`. La règle de `observed_prices` vaut aussi pour
-- `public.my_valued_stocks`, qui ne valorise que des stocks des mondes du joueur.
--
-- Colonnes des vues et types rendus inchangés (ADR 0006), vues non recréées. Le service n'est pas concerné : il
-- n'exécute pas ces deux fonctions et calcule ses taux par `game.city_rates(monde, règles)`, inchangée. Rejouable.

drop policy if exists labor_market_same_world on game.labor_market;
create policy labor_market_same_world on game.labor_market as restrictive for select to authenticated
  using (world_id in (select game.current_world_ids()));

drop policy if exists npc_population_same_world on game.npc_population;
create policy npc_population_same_world on game.npc_population as restrictive for select to authenticated
  using (world_id in (select game.current_world_ids()));

drop policy if exists price_candles_same_world on game.price_candles;
create policy price_candles_same_world on game.price_candles as restrictive for select to authenticated
  using (world_id in (select game.current_world_ids()));

drop policy if exists observed_prices_same_world on game.observed_prices;
create policy observed_prices_same_world on game.observed_prices as restrictive for select to authenticated
  using (world_id in (select game.current_world_ids()));

-- Carnet agrégé des ordres ouverts des seuls mondes du joueur (corps de la migration 10, plus le filtre du monde).
create or replace function game.order_book()
returns table (city_id uuid, good_id text, side text, price bigint, quantity bigint)
language sql stable security definer
set search_path = ''
as $$
  select o.city_id, o.good_id, o.side, o.price, sum(o.remaining)::bigint
  from game.orders o
  where o.status = 'open' and o.world_id in (select game.current_world_ids())
  group by o.city_id, o.good_id, o.side, o.price
$$;
revoke all on function game.order_book() from public;
grant execute on function game.order_book() to authenticated;

-- Taux en vigueur des cités des seuls mondes du joueur (corps de la migration 150, plus le filtre du monde).
create or replace function game.city_rates_in_force()
returns table (city_id uuid, market_tax_rate_bps integer, port_dues_coefficient_bps integer)
language sql stable security definer
set search_path = ''
as $$
  select r.city_id, r.market_tax_rate_bps, r.port_dues_coefficient_bps
  from config.versions v
  cross join game.worlds w
  cross join lateral game.city_rates(w.id, v.payload) r
  where v.id = config.active_version_at(now()) and w.id in (select game.current_world_ids());
$$;
revoke all on function game.city_rates_in_force() from public, anon, oikos_service;
grant execute on function game.city_rates_in_force() to authenticated;
