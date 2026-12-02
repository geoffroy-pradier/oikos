-- Cosmétiques de la boutique (docs/specs/09-monetisation.md ; ADR 0011 ; ticket 753). Des blasons d'apparat et des
-- cadres de profil, dessinés en SVG dans le dépôt, s'ajoutent à la liste fermée des droits. `house_cosmetics` garde le
-- choix de chaque maison, au plus un cosmétique par emplacement, parmi les droits en cours de son compte ; tout joueur
-- connecté le lit pour les maisons de son monde par `public.house_cosmetics`. Rien ici ne touche le grand livre, le
-- journal des stocks, la Timè, la Charis ni l'Hybris : un cosmétique est un dessin.
-- Rejouable (`if not exists`, `create or replace` à signature inchangée, déclencheur et règles recréés, contraintes de
-- la liste des droits remplacées seulement si elles ignorent encore les cosmétiques, vue créée une fois). Le code
-- précédent ne lit ni n'écrit `house_cosmetics`, et n'écrit que le droit `patron`, toujours admis.

do $do$
begin
  if not exists (select 1 from pg_constraint where conrelid = 'game.entitlements'::regclass
                   and conname = 'entitlements_entitlement' and pg_get_constraintdef(oid) like '%''frame_gilded''%') then
    alter table game.entitlements drop constraint if exists entitlements_entitlement;
    alter table game.entitlements add constraint entitlements_entitlement
      check (entitlement in ('patron', 'blazon_star', 'blazon_lyre', 'frame_laurel', 'frame_gilded'));
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'game.shop_orders'::regclass
                   and conname = 'shop_orders_grants' and pg_get_constraintdef(oid) like '%''frame_gilded''%') then
    alter table game.shop_orders drop constraint if exists shop_orders_grants;
    alter table game.shop_orders add constraint shop_orders_grants
      check (cardinality(grants) >= 1
             and grants <@ array['patron', 'blazon_star', 'blazon_lyre', 'frame_laurel', 'frame_gilded']);
  end if;
end $do$;

create table if not exists game.house_cosmetics (
  house_id uuid primary key references game.houses (id) on delete cascade,
  -- Nul : le blason choisi à la fondation, sans cadre.
  blazon text,
  frame text,
  updated_at timestamptz not null default now(),
  constraint house_cosmetics_blazon check (blazon in ('blazon_star', 'blazon_lyre')),
  constraint house_cosmetics_frame check (frame in ('frame_laurel', 'frame_gilded'))
);

-- Un cosmétique se choisit parmi les droits en cours du compte de la maison ; un emplacement inchangé n'est pas
-- relu. Daté par la base ; la maison ne change pas.
create or replace function game.guard_house_cosmetics() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  account uuid;
  chosen text;
begin
  if tg_op = 'UPDATE' and new.house_id <> old.house_id then
    raise exception 'a choice keeps its house' using errcode = 'restrict_violation';
  end if;
  select h.user_id into account from game.houses h where h.id = new.house_id;
  foreach chosen in array array_remove(array[
    case when tg_op = 'INSERT' or new.blazon is distinct from old.blazon then new.blazon end,
    case when tg_op = 'INSERT' or new.frame is distinct from old.frame then new.frame end], null)
  loop
    if not exists (select 1 from game.entitlements e
                   where e.user_id = account and e.entitlement = chosen
                     and e.starts_at <= now() and (e.ends_at is null or e.ends_at > now())) then
      raise exception 'a cosmetic is chosen among the current entitlements of the account'
        using errcode = 'check_violation', constraint = 'house_cosmetics_owned';
    end if;
  end loop;
  new.updated_at := now();
  return new;
end $$;
revoke execute on function game.guard_house_cosmetics() from public, anon, authenticated, oikos_service;
drop trigger if exists house_cosmetics_guard on game.house_cosmetics;
create trigger house_cosmetics_guard before insert or update on game.house_cosmetics
  for each row execute function game.guard_house_cosmetics();

-- Droits : tout joueur connecté lit le choix des maisons de son monde (la règle restrictive de `game.houses` borne la
-- sous-requête) ; seul le service l'écrit ; rien ne se supprime hors de la maison.
alter table game.house_cosmetics enable row level security;
revoke all on game.house_cosmetics from public, anon, authenticated, oikos_service;
grant select (house_id, blazon, frame) on game.house_cosmetics to authenticated;
grant select on game.house_cosmetics to oikos_service;
grant insert (house_id, blazon, frame) on game.house_cosmetics to oikos_service;
grant update (blazon, frame) on game.house_cosmetics to oikos_service;
drop policy if exists house_cosmetics_same_world on game.house_cosmetics;
create policy house_cosmetics_same_world on game.house_cosmetics for select to authenticated
  using (exists (select 1 from game.houses h where h.id = house_cosmetics.house_id));
drop policy if exists service_all on game.house_cosmetics;
create policy service_all on game.house_cosmetics for all to oikos_service using (true) with check (true);

-- Lecture publique, sous les règles par ligne (vue créée une fois, ADR 0006).
do $do$
begin
  if to_regclass('public.house_cosmetics') is null then
    create view public.house_cosmetics with (security_invoker = true) as
      select house_id, blazon, frame from game.house_cosmetics;
  end if;
end $do$;
revoke all on public.house_cosmetics from public, anon, authenticated, oikos_service, service_role;
grant select on public.house_cosmetics to authenticated;
