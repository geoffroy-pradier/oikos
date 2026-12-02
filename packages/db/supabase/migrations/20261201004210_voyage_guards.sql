-- Gardes des voyages et des navires, suites de la relecture du domaine (docs/specs/04-systemes-gestion.md, 4.6 ;
-- docs/specs/12-modele-donnees.md ; ticket 1107). Clauses retirées, aucune n'admettant ni ne refusant un état que les
-- autres gardes laissent atteindre (preuve par mutation, pgTAP 1107_voyage_guards) :
-- - le chargement dans le contrôle du voyage, que la migration 20261201004200 contrôle ligne par ligne ;
-- - « à quai ailleurs » et la cité de départ dans le navire reparti d'un voyage arrivé : un navire ne repart que d'où il
--   est à quai, et le voyage reparti contrôle lui-même son navire à la même validation ;
-- - la date et la cité de départ du voyage dans la mise en mer d'un navire : un navire à quai avec un voyage en mer ne
--   survit pas à la validation qui l'a fait partir, et ne change de quai que par la mer.
-- Rejouable (`create or replace` aux signatures inchangées). Compatible avec le code précédent, qui n'écrit que des
-- états que ces gardes admettaient déjà.

-- Contrôle des voyages à la validation (migrations 80, 81 et 20261130000700), sans le chargement, contrôlé ligne par
-- ligne (migration 20261201004200). Arrivé, le navire est à quai dans la cité d'arrivée, ou de nouveau en mer.
create or replace function game.check_voyage_settled() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  voyage record;
  docked uuid;
begin
  select v.* into voyage from game.voyages v where v.id = new.id;
  select s.docked_city_id into docked from game.ships s where s.id = voyage.ship_id;
  if exists (select 1 from game.voyages v
             where (v.id = voyage.escorted_voyage_id or v.escorted_voyage_id = voyage.id)
               and v.arrived_at is distinct from voyage.arrived_at) then
    raise exception 'a convoy arrives together' using errcode = 'restrict_violation';
  end if;
  if voyage.arrived_at is null then
    if docked is not null then
      raise exception 'a ship at sea is docked nowhere' using errcode = 'restrict_violation';
    end if;
    return null;
  end if;
  if docked is distinct from voyage.to_city_id and not exists (
       select 1 from game.voyages v where v.ship_id = voyage.ship_id and v.arrived_at is null) then
    raise exception 'an arrived ship is docked in the arrival city' using errcode = 'restrict_violation';
  end if;
  if exists (select 1 from game.voyage_cargo c where c.voyage_id = voyage.id and not exists (
               select 1 from game.stock_ledger l
               where l.voyage_id = voyage.id and l.good_id = c.good_id and l.from_system = 'in_transit')) then
    raise exception 'an arrived voyage unloads all its cargo' using errcode = 'restrict_violation';
  end if;
  return null;
end;
$$;
revoke execute on function game.check_voyage_settled() from public, anon, authenticated, oikos_service;

-- Navires (migrations 51 et 80) : un navire prend la mer avec un voyage en mer. Ce voyage part forcément dans la
-- transaction et de la cité où le navire est à quai (garde du voyage), ce que la garde ne relit plus.
create or replace function game.guard_ship() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.created_at is distinct from now() then
      raise exception 'a ship is commissioned now' using errcode = 'restrict_violation';
    end if;
    if new.docked_city_id is null then
      raise exception 'a ship is commissioned docked in a city' using errcode = 'restrict_violation';
    end if;
    if new.laid_up_at is not null then
      raise exception 'a ship is commissioned in service' using errcode = 'restrict_violation';
    end if;
    return new;
  end if;
  if (new.id, new.world_id, new.house_id, new.class_id, new.created_at)
     is distinct from (old.id, old.world_id, old.house_id, old.class_id, old.created_at) then
    raise exception 'ship identity is immutable' using errcode = 'restrict_violation';
  end if;
  if new.docked_city_id is distinct from old.docked_city_id then
    if old.docked_city_id is not null and new.docked_city_id is not null then
      raise exception 'a ship moves only by sea' using errcode = 'restrict_violation';
    elsif new.docked_city_id is null and not exists (
        select 1 from game.voyages v where v.ship_id = new.id and v.arrived_at is null) then
      raise exception 'a ship puts to sea on a departing voyage' using errcode = 'restrict_violation';
    elsif new.docked_city_id is not null and (
        exists (select 1 from game.voyages v where v.ship_id = new.id and v.arrived_at is null)
        or (select v.to_city_id from game.voyages v where v.ship_id = new.id order by v.departed_at desc limit 1)
             is distinct from new.docked_city_id) then
      raise exception 'a ship docks where its voyage arrived' using errcode = 'restrict_violation';
    end if;
  end if;
  if new.laid_up_at is distinct from old.laid_up_at and new.laid_up_at is not null then
    if old.laid_up_at is not null then
      raise exception 'a lay-up date does not change' using errcode = 'restrict_violation';
    end if;
    if new.laid_up_at < now() or new.laid_up_at > clock_timestamp() then
      raise exception 'a ship is laid up by the transaction that writes it' using errcode = 'restrict_violation';
    end if;
  end if;
  return new;
end;
$$;
revoke execute on function game.guard_ship() from public, anon, authenticated, oikos_service;
