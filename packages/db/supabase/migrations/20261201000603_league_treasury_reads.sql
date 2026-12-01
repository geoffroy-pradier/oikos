-- Comptes publics du trésor des ligues et tarif préférentiel (docs/specs/06-cites-politique-communaute.md, 6.5 ;
-- 05-economie.md, 5.6 ; 12-modele-donnees.md ; ticket 738).
-- Tout joueur connecté lit, pour chaque ligue de son monde, le solde de son trésor (`public.league_treasury`) et ses flux
-- par jour de jeu et par nature (`public.league_treasury_flows`), comme ceux d'une cité ; un visiteur anonyme rien. Le
-- droit de port d'un navire d'une maison d'une cité membre, arrivant dans le port d'une autre cité de la même ligue, a la
-- remise `leagues.portDuesDiscountBps` : `game.city_rates` la calcule pour une maison (troisième paramètre), et la vue
-- `public.city_rates` dit la ligue de chaque cité et la remise de son port entre membres.
-- Rejouable ; types rendus des fonctions existantes inchangés (ADR 0006) ; `public.city_rates`, créée sous condition
-- (migration 150), gagne deux colonnes en fin de liste ; le code précédent lit les mêmes colonnes.

-- Trésor de chaque ligue des mondes du joueur : son solde, et ses flux par jour de jeu (compté comme celui d'une cité)
-- et par nature : contributions des cités, versement de la dissolution ; `other` recueille toute nature que la vue ne
-- connaît pas encore, pour que la somme des flux reste le solde. Ni le compte ni ses lignes.
create or replace function game.league_treasuries()
returns table (league_id uuid, balance bigint)
language sql stable security definer
set search_path = ''
as $$
  select a.league_id, a.balance from game.accounts a
  where a.league_id is not null and a.world_id in (select game.current_world_ids());
$$;
create or replace function game.league_treasury_flows()
returns table (league_id uuid, game_day integer, nature text, amount bigint)
language sql stable security definer
set search_path = ''
as $$
  select a.league_id,
         ((e.created_at at time zone c.timezone) - make_interval(hours => c.daily_close_hour))::date
           - date '1970-01-01',
         case e.kind when 'city.league_contribution' then 'contribution' when 'league.dissolution' then 'dissolution'
                     else 'other' end,
         sum(l.amount)::bigint
  from game.accounts a
  join game.ledger_lines l on l.account_id = a.id
  join game.ledger_entries e on e.id = l.entry_id
  left join game.clock_rules() c on true
  where a.league_id is not null and a.world_id in (select game.current_world_ids())
  group by 1, 2, 3
  having sum(l.amount) <> 0;
$$;
revoke all on function game.league_treasuries(), game.league_treasury_flows() from public, anon, oikos_service;
grant execute on function game.league_treasuries(), game.league_treasury_flows() to authenticated;
do $$
begin
  if to_regclass('public.league_treasury') is null then
    create view public.league_treasury with (security_invoker = true) as
      select league_id, balance from game.league_treasuries();
  end if;
  if to_regclass('public.league_treasury_flows') is null then
    create view public.league_treasury_flows with (security_invoker = true) as
      select league_id, game_day, nature, amount from game.league_treasury_flows();
  end if;
end $$;
revoke all on public.league_treasury, public.league_treasury_flows from public, anon;
grant select on public.league_treasury, public.league_treasury_flows to authenticated;

-- Taux en vigueur de chaque cité du monde pour les navires et les échanges d'une maison (5.6) : ceux de
-- `game.city_rates`, plus la remise du droit de port en points de base, `leagues.portDuesDiscountBps` des règles
-- données (nulle sans elle, ramenée entre 0 et 10 000), dans chaque port d'une autre cité d'une ligue en activité dont
-- la cité de la maison (sa citoyenneté, métèque comprise) est aussi membre, nulle ailleurs, et dans son propre port. À lire sous le verrou de l'agora, comme
-- les taux : la clôture, qui règle les décrets de ligue, le prend avant sa validation.
create or replace function game.city_rates(p_world_id uuid, p_rules jsonb, p_house_id uuid)
returns table (city_id uuid, market_tax_rate_bps integer, port_dues_coefficient_bps integer, port_dues_discount_bps integer)
language sql stable
set search_path = ''
as $$
  select r.city_id, r.market_tax_rate_bps, r.port_dues_coefficient_bps,
         case when port.league_id = home.league_id and r.city_id <> home.city_id
              then least(greatest(coalesce((p_rules #>> '{leagues,portDuesDiscountBps}')::integer, 0), 0), 10000)
              else 0 end
  from game.city_rates(p_world_id, p_rules) r
  left join game.league_members port on port.city_id = r.city_id and port.left_at is null
  left join (select m.league_id, z.city_id from game.citizenships z
             join game.league_members m on m.city_id = z.city_id and m.left_at is null
             where z.house_id = p_house_id) home on true;
$$;
revoke all on function game.city_rates(uuid, jsonb, uuid) from public, anon, authenticated;
grant execute on function game.city_rates(uuid, jsonb, uuid) to oikos_service;

-- Lecture des joueurs : la ligue en activité de chaque cité de leurs mondes et la remise de son port aux navires des
-- maisons des autres cités de cette ligue, sous la version en vigueur ; nulle hors de toute ligue.
create or replace function game.city_league_rates_in_force()
returns table (city_id uuid, league_id uuid, port_dues_discount_bps integer)
language sql stable security definer
set search_path = ''
as $$
  select c.id, m.league_id,
         case when m.league_id is null then 0
              else least(greatest(coalesce((v.payload #>> '{leagues,portDuesDiscountBps}')::integer, 0), 0), 10000) end
  from config.versions v
  cross join game.cities c
  left join game.league_members m on m.city_id = c.id and m.left_at is null
  where v.id = config.active_version_at(now()) and c.world_id in (select game.current_world_ids());
$$;
revoke all on function game.city_league_rates_in_force() from public, anon, oikos_service;
grant execute on function game.city_league_rates_in_force() to authenticated;
do $$
begin
  if not exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'city_rates' and column_name = 'port_dues_discount_bps') then
    create or replace view public.city_rates with (security_invoker = true) as
      select r.city_id, r.market_tax_rate_bps, r.port_dues_coefficient_bps, l.league_id, l.port_dues_discount_bps
      from game.city_rates_in_force() r
      left join game.city_league_rates_in_force() l on l.city_id = r.city_id;
  end if;
end $$;
grant select on public.city_rates to authenticated;
