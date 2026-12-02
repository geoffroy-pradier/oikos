-- Travailleurs de sa maison : seuls les sites qui emploient (docs/specs/04-systemes-gestion.md, 4.4 et 4.5 ; 07, 7.2 ;
-- ticket 1097, relecture #1093). La lecture de la migration 161 comptait aussi les travailleurs d'un site fermé (maison
-- PNJ, #717) ou d'un atelier que Némésis a fait déserter (#735), que la clôture n'emploie pas : ils prenaient des
-- logements aux autres sites de la maison, et la relance (`site.restart`) les comptait de même.
-- Un site fermé, ou déserté jusqu'à l'instant de reprise de son présage (encore à venir), n'emploie désormais personne :
-- sa ligne reste, à zéro travailleur, et les logements vont aux autres sites de la maison dans la cité.
-- Rejouable (`create or replace` d'une fonction au type de retour inchangé, ADR 0006) ; compatible avec le code
-- précédent, qui lit les mêmes colonnes.

-- Le reste de la fonction est celui de la migration 161.
create or replace function game.my_workforce()
returns table (house_id uuid, site_id uuid, city_id uuid, recipe_id text, workers integer, housed integer,
  unhoused integer)
language sql stable security definer
set search_path = ''
as $$
  with payload as (
    select v.payload from config.versions v where v.id = config.active_version_at(now())
  ),
  recipe as (
    select r ->> 'id' as id, coalesce((r ->> 'workers')::integer, 0) as workers
    from payload, jsonb_array_elements(
      case when jsonb_typeof(payload.payload -> 'recipes') = 'array' then payload.payload -> 'recipes' else '[]' end) r
  ),
  size as (
    select s ->> 'id' as id, (s ->> 'housingUnits')::integer as units,
           (s ->> 'minHabitableCondition')::integer as threshold
    from payload, jsonb_array_elements(
      case when jsonb_typeof(payload.payload #> '{properties,sizes}') = 'array'
        then payload.payload #> '{properties,sizes}' else '[]' end) s
  ),
  holding as (
    select coalesce(l.tenant_house_id, p.owner_house_id) as house_id, p.city_id,
           sum(case when p.upkeep_unpaid_since is null and p.condition >= z.threshold then z.units else 0 end) as units
    from game.properties p
    join size z on z.id = p.size_id
    left join game.leases l on l.property_id = p.id and l.ended_at is null
    where p.owner_house_id is not null
      and coalesce(l.tenant_house_id, p.owner_house_id) in (select game.current_house_ids())
    group by 1, 2
  ),
  employing as (
    select s.*, case
             when s.closed_at is not null then 0
             when exists (select 1 from game.nemesis_omens o where o.site_id = s.id and o.outcome = 'struck'
                            and o.resumes_at > now()) then 0
             else coalesce(r.workers, 0) end as workers
    from game.sites s left join recipe r on r.id = s.recipe_id
    where s.house_id in (select game.current_house_ids())
  ),
  staffed as (
    select e.house_id, e.id as site_id, e.city_id, e.recipe_id, e.workers,
           sum(e.workers) over (partition by e.house_id, e.city_id order by e.created_at, e.id) as through
    from employing e
  ),
  housed as (
    select st.*, greatest(0, least(st.workers, coalesce(h.units, 0) - (st.through - st.workers))) as housed
    from staffed st left join holding h on h.house_id = st.house_id and h.city_id = st.city_id
  )
  select house_id, site_id, city_id, recipe_id, workers::integer, housed::integer, (workers - housed)::integer
  from housed;
$$;
revoke all on function game.my_workforce() from public;
grant execute on function game.my_workforce() to authenticated;
