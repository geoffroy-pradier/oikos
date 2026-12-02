-- Demandes de remboursement et ornement d'un don remboursé (docs/specs/09-monetisation.md ; 15-back-office-olympe.md ;
-- ticket 754). L'équipe demande d'Olympe le remboursement d'une commande payée (`shop_refunds`, une demande par
-- commande, avec son auteur et son motif) ; le fournisseur rembourse, et son avis (migration 3100) rembourse la commande.
-- L'ornement posé d'un don remboursé est retiré de la cité (`removed_at`), dans la même transaction : les joueurs ne le
-- voient plus. Rien ne se supprime ; rien ne touche le grand livre ni les stocks.
-- Rejouable (`if not exists`, `create or replace` à signature inchangée, déclencheur et règles recréés). Compatible avec
-- le code précédent : il n'écrit ni cette colonne ni cette table.

alter table game.city_ornaments add column if not exists removed_at timestamptz;

-- Un ornement se réserve à l'ouverture du don et se pose à son paiement (#753) ; posé, il se retire une fois, dans la
-- transaction où l'avis rembourse le don. Ensuite, seuls le don et la signature s'effacent, avec le compte ou la maison.
create or replace function game.guard_city_ornament() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  donation game.shop_orders;
  donor uuid;
begin
  select * into donation from game.shop_orders o where o.id = new.order_id;
  if tg_op = 'INSERT' then
    select h.id into donor from game.houses h join game.citizenships c on c.house_id = h.id
      where h.user_id = donation.user_id and h.world_id = new.world_id and c.city_id = new.city_id;
    if donation.status is distinct from 'open' or donation.created_at is distinct from now()
       or donation.offer_id <> 'city_donation' or cardinality(donation.grants) <> 0 or donor is null
       or (new.signed_by is not null and new.signed_by <> donor)
       or new.created_at is distinct from now() or new.placed_at is not null or new.removed_at is not null then
      raise exception 'an ornament is pledged by the donation opened now, in the city of the donor'
        using errcode = 'check_violation', constraint = 'city_ornaments_from_donation';
    end if;
    return new;
  end if;
  if (new.id, new.world_id, new.city_id, new.ornament, new.created_at)
       is distinct from (old.id, old.world_id, old.city_id, old.ornament, old.created_at)
     or (new.order_id is distinct from old.order_id and new.order_id is not null)
     or (new.signed_by is distinct from old.signed_by and new.signed_by is not null) then
    raise exception 'an ornament keeps its terms' using errcode = 'restrict_violation';
  end if;
  if new.placed_at is distinct from old.placed_at then
    if old.placed_at is not null or donation.status is distinct from 'paid' or donation.settled_at is distinct from now() then
      raise exception 'an ornament is placed once, by the donation paid now'
        using errcode = 'restrict_violation', constraint = 'city_ornaments_placed_once';
    end if;
    new.placed_at := now();
  end if;
  if new.removed_at is distinct from old.removed_at then
    if old.removed_at is not null or new.placed_at is null or donation.status is distinct from 'refunded'
       or donation.refunded_at is distinct from now() then
      raise exception 'a placed ornament is removed once, by the donation refunded now'
        using errcode = 'restrict_violation', constraint = 'city_ornaments_removed_once';
    end if;
    new.removed_at := now();
  end if;
  return new;
end $$;
revoke execute on function game.guard_city_ornament() from public, anon, authenticated, oikos_service;

-- Demandes de remboursement faites d'Olympe : une par commande payée, avec son auteur et son motif ; l'équipe seule les
-- lit, par l'API. Elles ne changent plus ; elles partent avec la commande.
create table if not exists game.shop_refunds (
  order_id uuid primary key references game.shop_orders (id) on delete cascade,
  requested_by uuid references auth.users (id) on delete set null,
  reason text not null,
  requested_at timestamptz not null default now(),
  constraint shop_refunds_reason check (char_length(reason) between 1 and 500)
);
create or replace function game.guard_shop_refund() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    if (new.order_id, new.reason, new.requested_at) is distinct from (old.order_id, old.reason, old.requested_at)
       or (new.requested_by is distinct from old.requested_by and new.requested_by is not null) then
      raise exception 'a refund request does not change' using errcode = 'restrict_violation';
    end if;
    return new;
  end if;
  if not exists (select 1 from game.shop_orders o where o.id = new.order_id and o.status = 'paid')
     or new.requested_at is distinct from now() then
    raise exception 'a refund is requested now, for a paid order'
      using errcode = 'check_violation', constraint = 'shop_refunds_of_paid_order';
  end if;
  return new;
end $$;
revoke execute on function game.guard_shop_refund() from public, anon, authenticated, oikos_service;
drop trigger if exists shop_refunds_guard on game.shop_refunds;
create trigger shop_refunds_guard before insert or update on game.shop_refunds
  for each row execute function game.guard_shop_refund();

-- Droits : le service demande et retire l'ornement ; les joueurs ne voient plus un ornement retiré.
alter table game.shop_refunds enable row level security;
revoke all on game.shop_refunds from public, anon, authenticated, oikos_service;
grant select, insert (order_id, requested_by, reason) on game.shop_refunds to oikos_service;
drop policy if exists service_all on game.shop_refunds;
create policy service_all on game.shop_refunds for all to oikos_service using (true) with check (true);
grant update (removed_at) on game.city_ornaments to oikos_service;
drop policy if exists city_ornaments_placed_same_world on game.city_ornaments;
create policy city_ornaments_placed_same_world on game.city_ornaments for select to authenticated
  using (placed_at is not null and removed_at is null and world_id in (select game.current_world_ids()));
