-- Biens d'une consultation et surplus d'une grâce, gardés à l'écriture (docs/specs/07-dieux-faveur-evenements.md, 7.1 et
-- 7.3 ; 12-modele-donnees.md ; tickets 266, 270 et 1104). Les contrôles différés des migrations 231 et 240 ne voient que
-- l'état du moment où ils sont joués : une transaction qui les joue tôt (`set constraints all immediate`) pouvait ensuite
-- rattacher des biens à une consultation, « payée en monnaie seulement », ou ajouter à une grâce consommée le surplus d'un
-- autre bien. Chaque mouvement est désormais vérifié à son écriture, quel que soit l'ordre des écritures.
-- Rejouable (`create or replace` aux signatures inchangées). Compatible avec le code précédent : l'API n'offre jamais de
-- biens pour une consultation, et `site.collect` verse le surplus d'une grâce après les extrants de la récolte, dans sa
-- transaction, de la part que fixe l'ampleur de la grâce (`graceSurplus`).

-- Un bien offert sort, dans la transaction de son offrande, du stock de sa maison dans sa cité (migration 181), et jamais
-- pour une offrande qui paie une consultation.
create or replace function game.check_offering_stock_movement() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.kind <> 'temple.offering' or new.from_inventory_id is null or not exists (
       select 1 from game.offerings o join game.inventories i on i.id = new.from_inventory_id
       where o.id = new.offering_id and o.created_at = now()
         and i.house_id = o.house_id and i.city_id = o.city_id) then
    raise exception 'an offering takes goods from its house stock in its city, when it is made'
      using errcode = 'restrict_violation';
  end if;
  if exists (select 1 from game.oracle_consultations c where c.offering_id = new.offering_id) then
    raise exception 'a consultation is paid in money only' using errcode = 'restrict_violation';
  end if;
  return new;
end;
$$;
revoke execute on function game.check_offering_stock_movement() from public, anon, authenticated, oikos_service;

-- Une consultation (migration 240) : son offrande, de sa maison, de sa cité et de sa transaction, n'a donné aucun bien.
create or replace function game.guard_oracle_consultation() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.created_at is distinct from now() or not exists (
       select 1 from game.offerings o
       where o.id = new.offering_id and o.created_at = now() and o.oboles > 0
         and (o.world_id, o.house_id, o.city_id) = (new.world_id, new.house_id, new.city_id)) then
    raise exception 'a consultation is paid by an offering of its house, now' using errcode = 'restrict_violation';
  end if;
  if exists (select 1 from game.stock_ledger s where s.offering_id = new.offering_id) then
    raise exception 'a consultation is paid in money only' using errcode = 'restrict_violation';
  end if;
  if (select count(distinct o.id) from unnest(new.oracle_ids) as u (id)
        join game.oracles o on o.id = u.id
        join game.world_events e on e.id = o.event_id
      where o.world_id = new.world_id and new.city_id in (e.city_id, e.other_city_id) and e.starts_at > now())
     <> cardinality(new.oracle_ids) then
    raise exception 'a consultation reveals distinct oracles of upcoming events of its city'
      using errcode = 'restrict_violation';
  end if;
  return new;
end;
$$;
revoke execute on function game.guard_oracle_consultation() from public, anon, authenticated, oikos_service;

-- Un surplus entre, dans la transaction qui consomme sa grâce par une récolte, au stock de sa maison dans la cité du site
-- (migration 231) ; c'est la part, arrondie vers le bas à l'ampleur de la grâce, d'un extrant de cette récolte : un
-- mouvement `site.collect` de la transaction, de `production` vers le même stock, du même bien.
create or replace function game.check_grace_stock_movement() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  grace game.graces_used;
begin
  select g.* into grace from game.graces_used g
  join game.sites s on s.id = g.site_id
  join game.inventories i on i.id = new.to_inventory_id
  where g.id = new.grace_use_id and g.consumed_at = now()
    and i.house_id = g.house_id and i.city_id = s.city_id;
  if not found then
    raise exception 'a grace surplus enters its house stock in the site city, when consumed'
      using errcode = 'restrict_violation';
  end if;
  if not exists (
       select 1 from game.stock_ledger l
       where l.to_inventory_id = new.to_inventory_id and l.good_id = new.good_id and l.from_system = 'production'
         and l.kind = 'site.collect' and l.created_at = now()
         and new.quantity = div(l.quantity::numeric * grace.magnitude_bps, 10000)) then
    raise exception 'a grace surplus is its share of an output of the collect' using errcode = 'restrict_violation';
  end if;
  return new;
end;
$$;
revoke execute on function game.check_grace_stock_movement() from public, anon, authenticated, oikos_service;
