-- Trésor, Charis et parc de logements des cités lisibles du seul monde du joueur (docs/specs/12-modele-donnees.md ;
-- ticket 875, partie c). Six fonctions exécutées au nom du propriétaire, seules sources de `public.city_treasury`,
-- `city_treasury_flows`, `city_charis`, `city_properties`, `property_offers` et `property_offers_upkeep`, rendaient à
-- un joueur connecté les cités de tous les mondes : solde et flux du trésor, Charis, parc et offres de biens.
--
-- Chaque fonction reprend le corps de sa dernière définition (migration 9940 pour le trésor, 182, 112, 122
-- et 300), plus un filtre sur `game.current_world_ids()` (migration 8570, #857) : un compte sans maison n'en lit rien,
-- un compte de plusieurs mondes (#604) lit chacun. Le monde est celui du compte du trésor, de la cité, du bien.
-- Types rendus inchangés (ADR 0006), vues non recréées ; droits redonnés comme à l'origine. Le service n'exécute
-- aucune de ces fonctions. Rejouable.

create or replace function game.city_treasuries()
returns table (city_id uuid, balance bigint)
language sql stable security definer
set search_path = ''
as $$
  select a.city_id, a.balance from game.accounts a
  where a.kind = 'treasury' and not a.npc_purse and a.bank_id is null and a.world_id in (select game.current_world_ids());
$$;

create or replace function game.city_treasury_flows()
returns table (city_id uuid, game_day integer, nature text, amount bigint)
language sql stable security definer
set search_path = ''
as $$
  select a.city_id,
         ((e.created_at at time zone c.timezone) - make_interval(hours => c.daily_close_hour))::date
           - date '1970-01-01',
         case
           when e.kind in ('market.trade', 'npc.purchase', 'property.sale') then 'market_tax'
           when e.kind = 'voyage.departure' then 'port_dues'
           when e.kind = 'city.public_works' then 'public_works'
           when e.kind = 'city.festival' then 'festival'
           else 'other'
         end,
         sum(l.amount)::bigint
  from game.accounts a
  join game.ledger_lines l on l.account_id = a.id
  join game.ledger_entries e on e.id = l.entry_id
  left join game.clock_rules() c on true
  where a.kind = 'treasury' and not a.npc_purse and a.bank_id is null and a.world_id in (select game.current_world_ids())
  group by 1, 2, 3
  having sum(l.amount) <> 0;
$$;
revoke all on function game.city_treasuries(), game.city_treasury_flows() from public, anon, oikos_service;
grant execute on function game.city_treasuries(), game.city_treasury_flows() to authenticated;

create or replace function game.city_charis()
returns table (city_id uuid, god_id text, charis bigint)
language sql stable security definer
set search_path = ''
as $$
  with patrons as (
    select c ->> 'id' as slug, c ->> 'patronGodId' as god_id,
           coalesce((select (g ->> 'cityCharisWeightBps')::bigint from jsonb_array_elements(v.payload -> 'gods') g
                     where g ->> 'id' = c ->> 'patronGodId'), 0) as weight
    from config.versions v
    cross join lateral jsonb_array_elements(v.payload -> 'cities') c
    where v.id = config.active_version_at(now()) and c ->> 'patronGodId' is not null
  )
  select city.id, p.god_id, least(div(coalesce(sum(f.charis), 0) * p.weight, 10000), 9007199254740991)::bigint
  from patrons p
  join game.cities city on city.slug = p.slug and city.world_id in (select game.current_world_ids())
  left join game.citizenships z on z.city_id = city.id and z.status = 'citizen'
  left join game.favor f on f.house_id = z.house_id and f.god_id = p.god_id
  group by city.id, p.god_id, p.weight;
$$;
revoke all on function game.city_charis() from public;
grant execute on function game.city_charis() to authenticated;

create or replace function game.city_properties()
returns table (id uuid, city_id uuid, size_id text, lot integer, for_sale boolean, condition integer)
language sql stable security definer
set search_path = ''
as $$
  select p.id, p.city_id, p.size_id, p.lot, p.owner_house_id is null,
         case when p.owner_house_id is null then p.condition end
  from game.properties p
  where p.world_id in (select game.current_world_ids());
$$;
revoke all on function game.city_properties() from public;
grant execute on function game.city_properties() to authenticated;

create or replace function game.property_offers()
returns table (property_id uuid, city_id uuid, size_id text, lot integer, condition integer, kind text,
               price_oboles bigint, listed_at timestamptz)
language sql stable security definer
set search_path = ''
as $$
  select p.id, p.city_id, p.size_id, p.lot, p.condition, o.kind, o.price_oboles, o.created_at
  from game.property_listings o join game.properties p on p.id = o.property_id
  where o.closed_at is null and p.world_id in (select game.current_world_ids());
$$;
revoke all on function game.property_offers() from public;
grant execute on function game.property_offers() to authenticated;

create or replace function game.property_offers_upkeep()
returns table (property_id uuid, city_id uuid, size_id text, lot integer, condition integer, kind text,
               price_oboles bigint, listed_at timestamptz, upkeep_unpaid boolean, upkeep_unpaid_day integer)
language sql stable security definer
set search_path = ''
as $$
  select p.id, p.city_id, p.size_id, p.lot, p.condition, o.kind, o.price_oboles, o.created_at,
         p.upkeep_unpaid_since is not null,
         (((p.upkeep_unpaid_since at time zone c.timezone) - make_interval(hours => c.daily_close_hour))::date
           - date '1970-01-01')::integer
  from game.property_listings o
  join game.properties p on p.id = o.property_id
  left join game.clock_rules() c on true
  where o.closed_at is null and p.world_id in (select game.current_world_ids());
$$;
revoke all on function game.property_offers_upkeep() from public;
grant execute on function game.property_offers_upkeep() to authenticated;
