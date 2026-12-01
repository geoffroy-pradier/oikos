-- Escales des marchands PNJ (docs/specs/08-ia.md, 8.1 ; 07-dieux-faveur-evenements.md, 7.4 ; ticket 744) : une
-- escale d'un marchand étranger dans une cité, planifiée par la clôture comme un événement du monde, et ses offres
-- au prix affiché. Rejouable (`if not exists`, `create or replace` aux signatures inchangées, déclencheurs et règles
-- recréés) ; le code précédent ne lit ni n'écrit ces tables.

-- Une escale : son marchand (le modèle de la configuration), sa cité, ses jours de jeu (`end_day` exclu) et leurs
-- instants, et la graine de son jour. Au plus une escale d'un marchand commence un jour donné ; elle est planifiée par
-- la clôture de `planned_day`, avant ce jour.
create table if not exists game.merchant_visits (
  id uuid primary key default game.uuid_v7(),
  world_id uuid not null references game.worlds (id),
  model text not null check (model ~ '^[a-z][a-z0-9_]{1,31}$'),
  city_id uuid not null,
  planned_day integer not null check (planned_day >= 0),
  start_day integer not null,
  end_day integer not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  seed text not null check (seed ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  constraint merchant_visits_once unique (world_id, model, start_day),
  constraint merchant_visits_id_world_unique unique (id, world_id),
  constraint merchant_visits_city_same_world foreign key (city_id, world_id) references game.cities (id, world_id),
  constraint merchant_visits_days check (planned_day < start_day and start_day < end_day),
  constraint merchant_visits_instants check (starts_at < ends_at),
  constraint merchant_visits_played_close foreign key (world_id, planned_day)
    references game.daily_closes (world_id, game_day) deferrable initially deferred
);
create index if not exists merchant_visits_world_start_idx on game.merchant_visits (world_id, starts_at);

-- Une offre : un bien, un sens vu du marchand (`buy` : il achète aux maisons ; `sell` : il leur vend), la quantité
-- offerte sur toute l'escale et le prix affiché, fixé à la planification. Une fois par bien et par sens.
create table if not exists game.merchant_offers (
  id uuid primary key default game.uuid_v7(),
  world_id uuid not null,
  visit_id uuid not null,
  good_id text not null check (good_id ~ '^[a-z][a-z0-9_]{1,31}$'),
  side text not null check (side in ('buy', 'sell')),
  quantity bigint not null check (quantity > 0),
  price_oboles bigint not null check (price_oboles > 0),
  created_at timestamptz not null default now(),
  constraint merchant_offers_once unique (visit_id, good_id, side),
  constraint merchant_offers_id_world_unique unique (id, world_id),
  constraint merchant_offers_visit_same_world foreign key (visit_id, world_id)
    references game.merchant_visits (id, world_id)
);

-- Une escale naît maintenant, dans la transaction de la clôture de son jour de planification (même montage que
-- `guard_world_event`), et commence plus tard. Ses offres naissent avec elle : dans une transaction qui tient le verrou
-- de clôture de son monde, avant que la clôture de planification ne soit enregistrée et avant que l'escale commence.
-- Ni l'une ni les autres ne changent ensuite.
create or replace function game.guard_merchant_visit() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  visit game.merchant_visits;
begin
  if tg_table_name = 'merchant_visits' then
    visit := new;
    if new.created_at is distinct from now() then
      raise exception 'a merchant visit is planned now' using errcode = 'restrict_violation';
    end if;
  else
    select * into visit from game.merchant_visits v where v.id = new.visit_id;
    if new.created_at is distinct from now() or visit.created_at is distinct from now() then
      raise exception 'a merchant offer is planned with its visit' using errcode = 'restrict_violation';
    end if;
  end if;
  if visit.starts_at <= now() then
    raise exception 'a merchant visit is planned before it starts' using errcode = 'restrict_violation';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('close:' || visit.world_id::text, 0));
  if exists (select 1 from game.daily_closes c where c.world_id = visit.world_id and c.game_day >= visit.planned_day) then
    raise exception 'a merchant visit is planned before its close is recorded' using errcode = 'restrict_violation';
  end if;
  return new;
end;
$$;
revoke execute on function game.guard_merchant_visit() from public, anon, authenticated, oikos_service;
drop trigger if exists merchant_visits_guard on game.merchant_visits;
create trigger merchant_visits_guard before insert on game.merchant_visits
  for each row execute function game.guard_merchant_visit();
drop trigger if exists merchant_offers_guard on game.merchant_offers;
create trigger merchant_offers_guard before insert on game.merchant_offers
  for each row execute function game.guard_merchant_visit();
drop trigger if exists merchant_visits_immutable on game.merchant_visits;
create trigger merchant_visits_immutable before update or delete on game.merchant_visits
  for each row execute function game.forbid_change();
drop trigger if exists merchant_visits_no_truncate on game.merchant_visits;
create trigger merchant_visits_no_truncate before truncate on game.merchant_visits
  for each statement execute function game.forbid_change();
drop trigger if exists merchant_offers_immutable on game.merchant_offers;
create trigger merchant_offers_immutable before update or delete on game.merchant_offers
  for each row execute function game.forbid_change();
drop trigger if exists merchant_offers_no_truncate on game.merchant_offers;
create trigger merchant_offers_no_truncate before truncate on game.merchant_offers
  for each statement execute function game.forbid_change();

-- Le moteur planifie ; aucun client ne lit encore ces tables (leur vue publique vient avec le marché).
alter table game.merchant_visits enable row level security;
alter table game.merchant_offers enable row level security;
revoke all on game.merchant_visits, game.merchant_offers from public, anon, authenticated, oikos_service;
grant select on game.merchant_visits, game.merchant_offers to oikos_service;
grant insert (world_id, model, city_id, planned_day, start_day, end_day, starts_at, ends_at, seed)
  on game.merchant_visits to oikos_service;
grant insert (world_id, visit_id, good_id, side, quantity, price_oboles) on game.merchant_offers to oikos_service;
drop policy if exists service_all on game.merchant_visits;
create policy service_all on game.merchant_visits for all to oikos_service using (true) with check (true);
drop policy if exists service_all on game.merchant_offers;
create policy service_all on game.merchant_offers for all to oikos_service using (true) with check (true);
