-- La feuille de départ lit la majoration de l'embargo (docs/specs/06-cites-politique-communaute.md, 6.5 ; 05-economie.md,
-- 5.6 ; ticket 742, suite de 741). `public.city_rates` dit, pour la maison du joueur connecté, la majoration de l'embargo
-- en cours que le port de chaque cité de son monde a déclaré contre sa cité (sa citoyenneté, métèque comprise), nulle
-- ailleurs : le client majore le coefficient du droit de port comme `game.city_rates` le fait pour l'API, et l'annonce.
-- Rejouable ; la vue, créée sous condition (migrations 150 et 603), gagne la colonne en fin de liste, sous condition
-- elle aussi (ADR 0006) ; le code précédent lit les mêmes colonnes.

create or replace function game.city_embargo_in_force()
returns table (city_id uuid, port_dues_embargo_bps integer)
language sql stable security definer
set search_path = ''
as $$
  select c.id, coalesce((select max(o.effect_bps) from game.citizenships z
                         cross join game.opposing_conflict(c.id, z.city_id) o
                         where z.house_id in (select game.current_house_ids()) and o.kind = 'embargo'
                           and o.side = 'declarer'), 0)
  from game.cities c where c.world_id in (select game.current_world_ids());
$$;
revoke all on function game.city_embargo_in_force() from public, anon, oikos_service;
grant execute on function game.city_embargo_in_force() to authenticated;
do $$
begin
  if not exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'city_rates' and column_name = 'port_dues_embargo_bps') then
    create or replace view public.city_rates with (security_invoker = true) as
      select r.city_id, r.market_tax_rate_bps, r.port_dues_coefficient_bps, l.league_id, l.port_dues_discount_bps,
             e.port_dues_embargo_bps
      from game.city_rates_in_force() r
      left join game.city_league_rates_in_force() l on l.city_id = r.city_id
      left join game.city_embargo_in_force() e on e.city_id = r.city_id;
  end if;
end $$;
grant select on public.city_rates to authenticated;
