-- Une cargaison entière, chargée puis perdue ou déchargée, suites de la relecture du domaine des voyages
-- (docs/specs/04-systemes-gestion.md, 4.6 ; docs/specs/12-modele-donnees.md ; ticket 1107).
-- 1. Une cargaison se perd en entier ou pas du tout, contrôlé à chaque sortie de `in_transit` par le déclencheur non
--    différable des mouvements. Le contrôle différé `stock_ledger_voyage_loss` pouvait être forcé entre deux écritures,
--    si bien qu'un bien était perdu et l'autre livré ; il est retiré.
-- 2. Chaque ligne de cargaison a son chargement, contrôlé à la validation ligne par ligne (`voyage_cargo_loaded`). Le
--    contrôle du voyage, forcé avant une ligne ajoutée, laissait une cargaison jamais chargée, que l'arrivée ne pouvait
--    décharger : chaque tick du monde échouait.
-- Rejouable (`create or replace` à signature inchangée, déclencheurs recréés, `drop ... if exists`). Compatible avec le
-- code précédent : l'API charge toute sa cargaison au départ, le moteur perd ou décharge toute une cargaison, et aucun
-- code ne nomme le contrôle retiré.

-- Mouvement rattaché à un voyage (migrations 81, 9960 et 202), avec, à toute sortie de `in_transit`, la même
-- destination que les sorties déjà écrites : une perte ne côtoie aucun déchargement, ni l'inverse, quel que soit
-- l'ordre. Un déclencheur avant chaque ligne voit celles que sa transaction a déjà écrites, et ne se diffère pas.
create or replace function game.check_voyage_stock_movement() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  voyage record;
  stock record;
  struck boolean;
begin
  select v.* into voyage from game.voyages v where v.id = new.voyage_id;
  -- Un voyage inconnu est laissé à la clé étrangère, un mouvement sans `in_transit` à la contrainte.
  if not found or (new.to_system is distinct from 'in_transit' and new.from_system is distinct from 'in_transit') then
    return new;
  end if;
  select i.house_id, i.city_id into stock from game.inventories i
  where i.id = coalesce(new.from_inventory_id, new.to_inventory_id);
  if new.to_system = 'in_transit' then
    if voyage.departed_at <> now() or voyage.arrived_at is not null then
      raise exception 'a voyage is loaded when it departs' using errcode = 'restrict_violation';
    end if;
    if (stock.house_id, stock.city_id) is distinct from (voyage.house_id, voyage.from_city_id) then
      raise exception 'a voyage loads from its house stock in its departure city' using errcode = 'restrict_violation';
    end if;
    if not exists (select 1 from game.voyage_cargo c
                   where c.voyage_id = voyage.id and c.good_id = new.good_id and c.quantity = new.quantity) then
      raise exception 'a voyage loads exactly its cargo' using errcode = 'restrict_violation';
    end if;
  else
    if voyage.arrived_at is null then
      raise exception 'a voyage unloads once arrived' using errcode = 'restrict_violation';
    end if;
    struck := exists (select 1 from game.nemesis_omens o where o.voyage_id = voyage.id and o.outcome = 'struck');
    if struck is distinct from (new.to_system is not distinct from 'nemesis') then
      raise exception 'a ship struck by Nemesis loses all its cargo to it, and no other does'
        using errcode = 'restrict_violation';
    end if;
    if new.to_system = 'lost_at_sea' then
      if voyage.loss_risk_bps = 0 then
        raise exception 'a voyage loses its cargo only on a risky crossing' using errcode = 'restrict_violation';
      end if;
    elsif new.to_system is distinct from 'nemesis'
          and (stock.house_id, stock.city_id) is distinct from (voyage.house_id, voyage.to_city_id) then
      raise exception 'a voyage unloads into its house stock in its arrival city' using errcode = 'restrict_violation';
    end if;
    if exists (select 1 from game.stock_ledger l where l.voyage_id = voyage.id and l.from_system = 'in_transit'
                 and l.to_system is distinct from new.to_system) then
      raise exception 'a voyage loses all its cargo or none' using errcode = 'restrict_violation';
    end if;
    if not exists (select 1 from game.stock_ledger l where l.voyage_id = voyage.id and l.good_id = new.good_id
                     and l.to_system = 'in_transit' and l.quantity = new.quantity) then
      raise exception 'a voyage unloads exactly what it loaded' using errcode = 'restrict_violation';
    end if;
  end if;
  return new;
end;
$$;
revoke execute on function game.check_voyage_stock_movement() from public, anon, authenticated, oikos_service;
drop trigger if exists stock_ledger_voyage_loss on game.stock_ledger;
drop function if exists game.check_voyage_loss();

-- À la validation, chaque ligne de cargaison (contrôle différé, ligne par ligne : le forcer avant une ligne ne la
-- soustrait pas au sien) a son chargement, de même bien et de même quantité. Le forcer plus tôt ne fait que refuser
-- la ligne : son chargement ne peut s'écrire qu'après elle.
create or replace function game.check_voyage_cargo_loaded() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from game.stock_ledger l where l.voyage_id = new.voyage_id and l.good_id = new.good_id
                   and l.to_system = 'in_transit' and l.quantity = new.quantity) then
    raise exception 'a voyage loads all its cargo' using errcode = 'restrict_violation';
  end if;
  return null;
end;
$$;
revoke execute on function game.check_voyage_cargo_loaded() from public, anon, authenticated, oikos_service;
drop trigger if exists voyage_cargo_loaded on game.voyage_cargo;
create constraint trigger voyage_cargo_loaded after insert on game.voyage_cargo
  deferrable initially deferred
  for each row execute function game.check_voyage_cargo_loaded();
