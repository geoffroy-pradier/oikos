-- Galère d'escorte et escorte (docs/specs/04-systemes-gestion.md, 4.6 ; docs/specs/12-modele-donnees.md ; ticket 740).
-- Un convoi est un voyage de tête, qui porte la cargaison, et les voyages de ses galères d'escorte, de la même
-- maison : chaque navire a son voyage, qui le met en mer et à quai comme avant, et un voyage d'escorte désigne
-- celui qu'il escorte (`escorted_voyage_id`). La base garantit qu'une escorte part avec son voyage de tête, encore en
-- mer (même maison, mêmes cités, même départ, même arrivée prévue), qu'elle n'escorte pas une autre escorte, qu'elle
-- ne porte aucune cargaison, et que tout le convoi est en mer ou arrivé au même instant, à chaque validation.
-- Rejouable (`if not exists`, contraintes posées sous condition, `create or replace` aux signatures inchangées).
-- Compatible avec le code précédent : il n'écrit pas la colonne (nulle : un voyage sans escorte), et ses voyages
-- restent admis tels quels.

alter table game.voyages add column if not exists escorted_voyage_id uuid;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'voyages_escorted_same_world') then
    alter table game.voyages add constraint voyages_escorted_same_world
      foreign key (escorted_voyage_id, world_id) references game.voyages (id, world_id);
  end if;
end $$;
create index if not exists voyages_escorted_voyage_id_idx on game.voyages (escorted_voyage_id)
  where escorted_voyage_id is not null;

-- Voyages (migrations 80 et 9960) : une escorte part avec son voyage de tête, déjà écrit dans la transaction, et le
-- voyage qu'elle escorte fait partie de son identité.
create or replace function game.guard_voyage() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  ship record;
  lead record;
begin
  if tg_op = 'INSERT' then
    if new.departed_at is distinct from now() then
      raise exception 'a voyage departs now' using errcode = 'restrict_violation';
    end if;
    if new.arrived_at is not null then
      raise exception 'a voyage departs at sea' using errcode = 'restrict_violation';
    end if;
    select s.docked_city_id, s.laid_up_at into ship from game.ships s where s.id = new.ship_id for update;
    if found and ship.docked_city_id is distinct from new.from_city_id then
      raise exception 'a voyage departs from the city where its ship is docked' using errcode = 'restrict_violation';
    end if;
    if found and ship.laid_up_at is not null then
      raise exception 'a laid-up ship does not sail' using errcode = 'restrict_violation';
    end if;
    if new.escorted_voyage_id is not null then
      -- Un voyage de tête inconnu est laissé à la clé étrangère.
      select v.* into lead from game.voyages v where v.id = new.escorted_voyage_id;
      if found and lead.escorted_voyage_id is not null then
        raise exception 'an escort escorts a leading voyage' using errcode = 'restrict_violation';
      end if;
      if found and lead.arrived_at is not null then
        raise exception 'an escort sails with a voyage at sea' using errcode = 'restrict_violation';
      end if;
      if found and (lead.house_id, lead.from_city_id, lead.to_city_id, lead.departed_at, lead.arrives_at)
           is distinct from (new.house_id, new.from_city_id, new.to_city_id, new.departed_at, new.arrives_at) then
        raise exception 'an escort sails with the voyage it escorts' using errcode = 'restrict_violation';
      end if;
    end if;
    return new;
  end if;
  if (new.id, new.world_id, new.house_id, new.ship_id, new.from_city_id, new.to_city_id, new.departed_at, new.arrives_at,
      new.loss_risk_bps, new.escorted_voyage_id)
     is distinct from (old.id, old.world_id, old.house_id, old.ship_id, old.from_city_id, old.to_city_id, old.departed_at,
      old.arrives_at, old.loss_risk_bps, old.escorted_voyage_id) then
    raise exception 'voyage identity is immutable' using errcode = 'restrict_violation';
  end if;
  if old.arrived_at is not null and new.arrived_at is distinct from old.arrived_at then
    raise exception 'an arrival is final' using errcode = 'restrict_violation';
  end if;
  if new.arrived_at > clock_timestamp() then
    raise exception 'a voyage does not arrive in the future' using errcode = 'restrict_violation';
  end if;
  return new;
end;
$$;
revoke execute on function game.guard_voyage() from public, anon, authenticated, oikos_service;

-- Cargaison (migration 80) : écrite dans la transaction du départ, jamais pour une escorte, qui ne porte rien.
create or replace function game.guard_voyage_cargo() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from game.voyages v where v.id = new.voyage_id and v.departed_at = now() and v.arrived_at is null) then
    raise exception 'a voyage is loaded when it departs' using errcode = 'restrict_violation';
  end if;
  if exists (select 1 from game.voyages v where v.id = new.voyage_id and v.escorted_voyage_id is not null) then
    raise exception 'an escort carries no cargo' using errcode = 'restrict_violation';
  end if;
  return new;
end;
$$;
revoke execute on function game.guard_voyage_cargo() from public, anon, authenticated, oikos_service;

-- Contrôle des voyages à la validation (migrations 80 et 81), convoi compris : un voyage est en mer ou arrivé au même
-- instant que celui qu'il escorte et que ses escortes, contrôlé avant la sortie du voyage en mer, pour qu'une escorte
-- en mer ne reste pas attachée à un voyage arrivé. Le déclencheur différé de la migration 80 reste.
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
  if exists (select 1 from game.voyage_cargo c where c.voyage_id = voyage.id and not exists (
               select 1 from game.stock_ledger l
               where l.voyage_id = voyage.id and l.good_id = c.good_id and l.to_system = 'in_transit')) then
    raise exception 'a voyage loads all its cargo' using errcode = 'restrict_violation';
  end if;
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
  if docked is distinct from voyage.to_city_id and (docked is not null or not exists (
       select 1 from game.voyages v where v.ship_id = voyage.ship_id and v.arrived_at is null
         and v.from_city_id = voyage.to_city_id)) then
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

-- Droits : le service écrit le voyage escorté au départ, jamais ensuite ; un joueur le lit pour ses voyages (règle
-- `voyages_read_own`, migration 81).
grant insert (escorted_voyage_id) on game.voyages to oikos_service;
grant select (escorted_voyage_id) on game.voyages to authenticated;
