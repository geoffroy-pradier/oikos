-- Prêt maritime : offres garanties par un voyage (docs/specs/05-economie.md, 5.4 ; 12-modele-donnees.md ; ticket 731).
-- Garantie `voyage` d'une offre (migration 0300) : un navire de l'emprunteur, sa cité de départ (`collateral_city_id`) et
-- sa cité d'arrivée (`collateral_to_city_id`), immuables ; le départ de ce navire sur cette route l'accepte (0501).
-- Rejouable (`if not exists`, contraintes et vues sous condition, `create or replace`) ; compatible avec le code
-- précédent, qui n'écrit ni ne lit ces colonnes.

alter table game.bank_loan_offers add column if not exists collateral_ship_id uuid;
alter table game.bank_loan_offers add column if not exists collateral_to_city_id uuid;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'bank_loan_offers_collateral_kind_known') then
    alter table game.bank_loan_offers drop constraint if exists bank_loan_offers_collateral_kind_check;
    alter table game.bank_loan_offers add constraint bank_loan_offers_collateral_kind_known
      check (collateral_kind in ('stock', 'property', 'voyage'));
    -- Le navire est celui de l'emprunteur, dans son monde : un navire ne change jamais de maison (4.6).
    alter table game.bank_loan_offers add constraint bank_loan_offers_ship_of_borrower
      foreign key (collateral_ship_id, borrower_house_id, world_id) references game.ships (id, house_id, world_id);
    alter table game.bank_loan_offers add constraint bank_loan_offers_to_city_same_world
      foreign key (collateral_to_city_id, world_id) references game.cities (id, world_id);
    alter table game.bank_loan_offers drop constraint if exists bank_loan_offers_collateral;
    alter table game.bank_loan_offers add constraint bank_loan_offers_collateral check (
      (collateral_kind = 'stock' and collateral_city_id is not null and collateral_good_id is not null
         and collateral_quantity is not null and collateral_property_id is null and collateral_ship_id is null
         and collateral_to_city_id is null)
      or (collateral_kind = 'property' and collateral_property_id is not null and collateral_city_id is null
         and collateral_good_id is null and collateral_quantity is null and collateral_ship_id is null
         and collateral_to_city_id is null)
      or (collateral_kind = 'voyage' and collateral_ship_id is not null and collateral_city_id is not null
         and collateral_to_city_id is not null and collateral_city_id <> collateral_to_city_id
         and collateral_good_id is null and collateral_quantity is null and collateral_property_id is null));
  end if;
end $$;

-- La migration 0300, plus la garantie d'un voyage, qui fait partie des conditions immuables de l'offre.
create or replace function game.guard_bank_loan_offer() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.created_at is distinct from now() or new.status is distinct from 'open' or new.closed_at is not null then
      raise exception 'a loan offer is made now, open' using errcode = 'restrict_violation';
    end if;
    if not exists (select 1 from game.houses h where h.id = new.borrower_house_id and h.kind = 'player') then
      raise exception 'a loan offer goes to a player house' using errcode = 'check_violation',
        constraint = 'bank_loan_offers_borrower_player';
    end if;
    if exists (select 1 from game.banks b where b.id = new.bank_id and b.house_id = new.borrower_house_id) then
      raise exception 'a bank does not lend to its own house' using errcode = 'check_violation',
        constraint = 'bank_loan_offers_not_own_bank';
    end if;
    return new;
  end if;
  if (new.id, new.world_id, new.bank_id, new.borrower_house_id, new.principal, new.rate_bps, new.term_days,
      new.collateral_kind, new.collateral_city_id, new.collateral_good_id, new.collateral_quantity,
      new.collateral_property_id, new.collateral_ship_id, new.collateral_to_city_id, new.created_at)
     is distinct from (old.id, old.world_id, old.bank_id, old.borrower_house_id, old.principal, old.rate_bps,
      old.term_days, old.collateral_kind, old.collateral_city_id, old.collateral_good_id, old.collateral_quantity,
      old.collateral_property_id, old.collateral_ship_id, old.collateral_to_city_id, old.created_at) then
    raise exception 'a loan offer keeps its terms' using errcode = 'restrict_violation';
  end if;
  if old.status <> 'open' then
    raise exception 'a closed loan offer does not change' using errcode = 'restrict_violation';
  end if;
  if new.status = 'accepted' and not game.written_by_owner_trigger(tg_relid) then
    raise exception 'a loan offer is accepted only by its loan' using errcode = 'restrict_violation';
  end if;
  new.closed_at := case when new.status = 'open' then null else now() end;
  return new;
end;
$$;
revoke execute on function game.guard_bank_loan_offer() from public, anon, authenticated, oikos_service;

-- Le service nomme le navire et la cité d'arrivée d'une offre ; l'emprunteur et le banquier les lisent (migration 0304).
grant insert (collateral_ship_id, collateral_to_city_id) on game.bank_loan_offers to oikos_service;
grant select (collateral_ship_id, collateral_to_city_id) on game.bank_loan_offers to authenticated;

-- Offres reçues et offres faites (migration 0304), plus le navire et la cité d'arrivée, en fin de colonnes.
do $do$
begin
  if not exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'my_loan_offers' and column_name = 'collateral_ship_id') then
    create or replace view public.my_loan_offers with (security_invoker = true) as
      select o.id, o.world_id, o.bank_id, b.name as bank_name, b.city_id as bank_city_id, o.borrower_house_id as house_id,
             o.principal, o.rate_bps, o.term_days, ceil(o.principal::numeric * o.rate_bps * o.term_days / 3650000)::bigint
               as interest, o.collateral_kind, o.collateral_city_id, o.collateral_good_id, o.collateral_quantity,
             o.collateral_property_id, o.status, o.created_at, o.closed_at, o.collateral_ship_id, o.collateral_to_city_id
      from game.bank_loan_offers o
      join game.banks b on b.id = o.bank_id
      where o.borrower_house_id in (select game.current_house_ids());
  end if;
  if not exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'my_bank_loan_offers'
                   and column_name = 'collateral_ship_id') then
    create or replace view public.my_bank_loan_offers with (security_invoker = true) as
      select o.id, o.world_id, o.bank_id, o.borrower_house_id, o.principal, o.rate_bps, o.term_days,
             ceil(o.principal::numeric * o.rate_bps * o.term_days / 3650000)::bigint as interest, o.collateral_kind,
             o.collateral_city_id, o.collateral_good_id, o.collateral_quantity, o.collateral_property_id, o.status,
             o.created_at, o.closed_at, o.collateral_ship_id, o.collateral_to_city_id
      from game.bank_loan_offers o
      join game.banks b on b.id = o.bank_id
      where b.house_id in (select game.current_house_ids());
  end if;
end $do$;
