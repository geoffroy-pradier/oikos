-- Jeux de l'Olympiade : classement provisoire lu sans calcul (docs/specs/06-cites-politique-communaute.md, 6.6 ;
-- 12-modele-donnees.md ; ticket 1270, partie 2). `my_games_standing` ne relance plus `games_scores` à chaque lecture : elle
-- lit le classement que la clôture quotidienne écrit dans `game.games_standings` (migration 6000), pour la seule Olympiade
-- en cours.
-- Rejouable (`create or replace` à signature et colonnes égales, droits recréés, classement réécrit par monde) ;
-- compatible avec le code précédent : la vue garde ses colonnes, et le classement de chaque monde que le moteur clôt est
-- écrit dès cette migration, tel que la lecture le calculait à cet instant.

-- Classement provisoire des maisons du compte connecté : pour chacune, et pour chaque épreuve ouverte, dans l'ordre de
-- la configuration, l'Olympiade en cours (celle du jour de jeu présent, à l'horloge et aux règles en vigueur), son rang
-- et le nombre de concurrents classables, tels que la dernière clôture de son monde les a écrits pour cette Olympiade.
-- Un classement écrit pour une autre Olympiade, ou pour d'autres jours (durée changée), n'est pas lu : rang nul,
-- aucun concurrent. Pour une épreuve de cités, c'est le rang de la cité de la maison. Au nom du propriétaire, qui lit
-- le classement de toutes les maisons ; sans paramètre, il ne rend que les maisons de l'appelant. Un compte sans maison
-- ne lit rien. Aucun score n'est lu ni rendu.
create or replace function game.my_games_standing()
returns table (house_id uuid, world_id uuid, olympiad integer, first_day integer, last_day integer, event text,
               city_id uuid, rank integer, competitors integer)
language sql stable security definer
set search_path = ''
as $body$
  with rules as (
    select r.olympiad_days as days, e.item ->> 'id' as event, e.position
    from game.games_rules() r
    cross join lateral jsonb_array_elements(
      case when jsonb_typeof(r.events) = 'array' then r.events else '[]'::jsonb end) with ordinality e (item, position)
    where r.olympiad_days > 0
  ), period as (
    -- Des Olympiades de `days` jours depuis le jour 4, lundi 5 janvier 1970, comme `olympiadOfGameDay`.
    select o.olympiad, 4 + o.olympiad * r.days as first_day, 3 + (o.olympiad + 1) * r.days as last_day
    from (select distinct days from rules) r
    cross join (select game.game_day_at(now()) as today) d
    cross join lateral (select floor((d.today - 4)::numeric / r.days)::integer as olympiad) o
    where d.today is not null
  ), mine as (
    select h.id, h.world_id, c.city_id
    from game.houses h
    left join game.citizenships c on c.house_id = h.id
    where h.user_id = (select auth.uid())
  )
  select m.id, m.world_id, p.olympiad, p.first_day, p.last_day, r.event,
         case when r.event = 'festival_spending' then m.city_id end, k.rank,
         coalesce((select max(s.competitors) from game.games_standings s
                   where s.world_id = m.world_id and s.event = r.event and s.olympiad = p.olympiad
                     and s.first_day = p.first_day and s.last_day = p.last_day), 0)
  from mine m
  cross join period p
  cross join rules r
  left join game.games_standings k on k.world_id = m.world_id and k.event = r.event and k.olympiad = p.olympiad
    and k.first_day = p.first_day and k.last_day = p.last_day
    and case when r.event = 'festival_spending' then k.city_id = m.city_id else k.house_id = m.id end
  order by m.id, r.position;
$body$;
revoke all on function game.my_games_standing() from public, anon, oikos_service;
grant execute on function game.my_games_standing() to authenticated;

-- Le classement de chaque monde, écrit dès maintenant comme la lecture le calculait jusqu'ici (jour présent, règles en
-- vigueur), pour que la lecture ne reste pas vide jusqu'à la prochaine clôture. Seuls les mondes que le moteur clôt
-- (une clôture enregistrée la veille ou le jour présent) : chaque écriture garde le verrou de clôture de son monde jusqu'à
-- la fin de la migration, et un monde à l'arrêt aura le sien à sa prochaine clôture. Un monde dont une clôture plus
-- récente est enregistrée garde le sien. Le verrou de clôture n'est pris que s'il est libre : un monde dont la clôture est
-- en cours est sauté, et le déploiement n'attend aucune clôture : cette clôture-là est celle du code précédent, qui
-- n'écrit pas, et ce monde lit « non classé » jusqu'à sa prochaine clôture sous le code nouveau (au plus un jour).
do $do$
declare
  w record;
begin
  for w in
    select x.id, d.today, r.olympiad_days
    from game.worlds x
    cross join game.games_rules() r
    cross join (select game.game_day_at(now()) as today) d
    where r.olympiad_days > 0 and d.today is not null
      and exists (select 1 from game.daily_closes c where c.world_id = x.id and c.game_day >= d.today - 1)
      and not exists (select 1 from game.daily_closes c where c.world_id = x.id and c.game_day > d.today)
      and not exists (select 1 from game.games_standings s where s.world_id = x.id and s.day > d.today)
    order by x.id
  loop
    if pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended('close:' || w.id::text, 0)) then
      perform game.write_games_standing(w.id, w.today, w.olympiad_days);
    end if;
  end loop;
end $do$;
