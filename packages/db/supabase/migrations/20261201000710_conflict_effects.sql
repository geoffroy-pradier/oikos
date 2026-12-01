-- Effets des conflits sur le transport (docs/specs/06-cites-politique-communaute.md, 6.5 ; 04-systemes-gestion.md, 4.6 ;
-- 05-economie.md, 5.6 ; ticket 741). `game.opposing_conflict` dit le conflit en cours qui oppose deux cités, au plus un
-- (migration 701) : `voyage.depart` y lit le blocus, qui refuse un départ entre les deux camps, et la guerre de course,
-- qui allonge le trajet. L'embargo majore le droit de port d'une maison du camp visé dans un port du camp déclarant :
-- `game.city_rates`, pour une maison, multiplie le coefficient de ce port par (10 000 + majoration) ÷ 10 000, arrondi au
-- point supérieur. Aucun effet ne prend un bien ni une obole au-delà de ce droit majoré.
-- Rejouable ; `game.city_rates` à trois paramètres garde ses colonnes et son type rendu (ADR 0006), et rend les mêmes taux
-- hors de tout embargo : le code précédent lit les mêmes colonnes.

-- Conflit en cours qui oppose la cité `p_city` à la cité `p_other`, et le camp de `p_city` ; aucun sinon.
create or replace function game.opposing_conflict(p_city uuid, p_other uuid)
returns table (conflict_id uuid, kind text, effect_bps integer, side text)
language sql stable
set search_path = ''
as $$
  select c.id, c.kind, c.effect_bps, mine.side
  from game.conflict_sides mine
  join game.conflict_sides theirs on theirs.conflict_id = mine.conflict_id and theirs.city_id = p_other
    and theirs.side <> mine.side
  join game.conflicts c on c.id = mine.conflict_id and c.ended_at is null
  where mine.city_id = p_city;
$$;
revoke execute on function game.opposing_conflict(uuid, uuid) from public, anon, authenticated;
grant execute on function game.opposing_conflict(uuid, uuid) to oikos_service;

-- Taux en vigueur de chaque cité du monde pour les navires et les échanges d'une maison (5.6) : ceux de la migration 603
-- (taux de la cité, remise entre membres d'une ligue), et, dans le port d'une cité qui a déclaré un embargo en cours à la
-- cité de la maison (sa citoyenneté, métèque comprise), le coefficient du droit de port majoré de l'embargo. À lire sous le
-- verrou de l'agora, comme les taux : la clôture, qui déclare et finit les conflits, le prend avant sa validation.
create or replace function game.city_rates(p_world_id uuid, p_rules jsonb, p_house_id uuid)
returns table (city_id uuid, market_tax_rate_bps integer, port_dues_coefficient_bps integer, port_dues_discount_bps integer)
language sql stable
set search_path = ''
as $$
  select r.city_id, r.market_tax_rate_bps,
         case when embargo.effect_bps is null then r.port_dues_coefficient_bps
              else ((r.port_dues_coefficient_bps::bigint * (10000 + embargo.effect_bps) + 9999) / 10000)::integer end,
         case when port.league_id = home.league_id and r.city_id <> home.city_id
              then least(greatest(coalesce((p_rules #>> '{leagues,portDuesDiscountBps}')::integer, 0), 0), 10000)
              else 0 end
  from game.city_rates(p_world_id, p_rules) r
  left join game.league_members port on port.city_id = r.city_id and port.left_at is null
  left join (select m.league_id, z.city_id from game.citizenships z
             join game.league_members m on m.city_id = z.city_id and m.left_at is null
             where z.house_id = p_house_id) home on true
  left join lateral (select o.effect_bps from game.citizenships z
                     cross join game.opposing_conflict(r.city_id, z.city_id) o
                     where z.house_id = p_house_id and o.kind = 'embargo' and o.side = 'declarer') embargo on true;
$$;
revoke all on function game.city_rates(uuid, jsonb, uuid) from public, anon, authenticated;
grant execute on function game.city_rates(uuid, jsonb, uuid) to oikos_service;
