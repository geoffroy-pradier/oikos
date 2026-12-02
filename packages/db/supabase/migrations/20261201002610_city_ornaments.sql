-- Don à la cité (docs/specs/09-monetisation.md ; ticket 753) : « financement d'un ornement visible par tous, signé du
-- donateur ». Un don est une commande de la boutique au montant libre (`city_donation`), sans droit ni durée, seule
-- commande sans droit ; il réserve un ornement dans la cité de la maison du donateur, signé de son nom ou anonyme, que
-- l'avis du fournisseur pose quand il paie la commande. Tout joueur connecté lit les ornements posés des cités de son monde par `public.city_ornaments`,
-- sans montant : le montant n'est que dans la commande, que seul le donateur lit. Rien ici ne touche le grand livre, le
-- journal des stocks, la Timè, la Charis ni l'Hybris.
-- Rejouable (`if not exists`, `create or replace` à signature inchangée, déclencheur et règles recréés, contrainte
-- des droits d'une commande remplacée seulement si elle ignore encore le don, vue créée une fois). Le code précédent
-- n'ouvre que des commandes à droits, toujours admises, et ne lit ni n'écrit `city_ornaments`.

do $do$
begin
  if not exists (select 1 from pg_constraint where conrelid = 'game.shop_orders'::regclass
                   and conname = 'shop_orders_grants' and pg_get_constraintdef(oid) like '%''city_donation''%') then
    alter table game.shop_orders drop constraint if exists shop_orders_grants;
    alter table game.shop_orders add constraint shop_orders_grants
      check ((offer_id = 'city_donation') = (cardinality(grants) = 0)
             and (offer_id <> 'city_donation' or duration_days is null)
             and grants <@ array['patron', 'blazon_star', 'blazon_lyre', 'frame_laurel', 'frame_gilded']);
  end if;
end $do$;

create table if not exists game.city_ornaments (
  id uuid primary key default game.uuid_v7(),
  -- Le don qui le finance ; nul après l'effacement du compte du donateur : l'ornement posé reste à la cité.
  order_id uuid unique references game.shop_orders (id) on delete set null,
  world_id uuid not null,
  city_id uuid not null,
  ornament text not null,
  -- Maison du donateur s'il signe ; nul : anonyme.
  signed_by uuid references game.houses (id) on delete set null,
  created_at timestamptz not null default now(),
  -- Pose, au paiement du don ; nul tant qu'il n'est pas payé.
  placed_at timestamptz,
  constraint city_ornaments_city_world foreign key (city_id, world_id) references game.cities (id, world_id),
  constraint city_ornaments_ornament check (ornament in ('stele', 'statue', 'fountain'))
);
create index if not exists city_ornaments_city_idx on game.city_ornaments (city_id, placed_at);

-- Un ornement se réserve dans la transaction qui ouvre le don, dans la cité de la maison du donateur, signé d'elle ou
-- anonyme ; il se pose une fois, dans la transaction où l'avis paie le don, daté par la base. Ensuite, seuls le don et la
-- signature s'effacent, avec le compte ou la maison.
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
       or new.created_at is distinct from now() or new.placed_at is not null then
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
  return new;
end $$;
revoke execute on function game.guard_city_ornament() from public, anon, authenticated, oikos_service;
drop trigger if exists city_ornaments_guard on game.city_ornaments;
create trigger city_ornaments_guard before insert or update on game.city_ornaments
  for each row execute function game.guard_city_ornament();

-- Droits : un joueur connecté lit les ornements posés des cités de son monde, sans le don ni la date de réservation ;
-- seul le service réserve et pose ; rien ne se supprime.
alter table game.city_ornaments enable row level security;
revoke all on game.city_ornaments from public, anon, authenticated, oikos_service;
grant select (id, city_id, ornament, signed_by, placed_at) on game.city_ornaments to authenticated;
grant select on game.city_ornaments to oikos_service;
grant insert (order_id, world_id, city_id, ornament, signed_by) on game.city_ornaments to oikos_service;
grant update (placed_at) on game.city_ornaments to oikos_service;
drop policy if exists city_ornaments_placed_same_world on game.city_ornaments;
create policy city_ornaments_placed_same_world on game.city_ornaments for select to authenticated
  using (placed_at is not null and world_id in (select game.current_world_ids()));
drop policy if exists service_all on game.city_ornaments;
create policy service_all on game.city_ornaments for all to oikos_service using (true) with check (true);

-- Lecture publique, sous les règles par ligne (vue créée une fois, ADR 0006).
do $do$
begin
  if to_regclass('public.city_ornaments') is null then
    create view public.city_ornaments with (security_invoker = true) as
      select id, city_id, ornament, signed_by as donor_house_id, placed_at from game.city_ornaments;
  end if;
end $do$;
revoke all on public.city_ornaments from public, anon, authenticated, oikos_service, service_role;
grant select on public.city_ornaments to authenticated;
