-- Boutique (docs/specs/09-monetisation.md ; 12-modele-donnees.md ; ADR 0015 ; ticket 751). Le jeu ne vend aucun avantage
-- de puissance : une commande paie en euros, hors du jeu, des droits d'une liste fermée, et rien ici ne touche le grand
-- livre, le journal des stocks ni une valeur d'équilibrage. `shop_orders` garde les commandes ouvertes par
-- `shop.checkout`, `entitlements` les droits accordés par une commande payée, `payment_notices` les avis reçus du
-- fournisseur, un par identifiant d'avis. Seul le service écrit ; un compte lit ses commandes et ses droits par
-- `public.my_shop_orders` et `public.my_entitlements`, sous règle par ligne (`public.my_orders` est déjà la vue des
-- ordres de l'agora). Commandes et droits partent avec le compte ; un avis reste, sans sa commande.
-- Rejouable (`if not exists`, `create or replace` à signature inchangée, déclencheurs et règles recréés, contraintes
-- des compteurs de refus élargies et vues créées une fois) ; le code précédent ne lit ni n'écrit ces tables, et
-- n'écrit que les anciennes valeurs de ces compteurs.

create table if not exists game.shop_orders (
  id uuid primary key default game.uuid_v7(),
  user_id uuid not null references auth.users (id) on delete cascade,
  offer_id text not null,
  -- Prix en centimes d'euro, droits accordés et durée de l'abonnement en jours (nulle : sans fin), tels que la
  -- configuration les donnait à l'ouverture : l'avis accorde ce que la commande a vendu.
  price_cents integer not null,
  grants text[] not null,
  duration_days integer,
  provider text not null,
  status text not null default 'open',
  created_at timestamptz not null default now(),
  settled_at timestamptz,
  constraint shop_orders_offer check (offer_id ~ '^[a-z][a-z0-9_]{0,31}$'),
  constraint shop_orders_price check (price_cents between 1 and 100000),
  constraint shop_orders_grants check (cardinality(grants) >= 1 and grants <@ array['patron']),
  constraint shop_orders_duration check (duration_days between 1 and 366),
  constraint shop_orders_provider check (provider in ('fake')),
  constraint shop_orders_status check (status in ('open', 'paid', 'failed')),
  constraint shop_orders_settled check ((status = 'open') = (settled_at is null))
);
create index if not exists shop_orders_user_idx on game.shop_orders (user_id, created_at desc);

create table if not exists game.entitlements (
  id uuid primary key default game.uuid_v7(),
  user_id uuid not null references auth.users (id) on delete cascade,
  entitlement text not null,
  starts_at timestamptz not null default now(),
  -- Fin exclue ; nulle : sans fin.
  ends_at timestamptz,
  -- Origine : la commande payée qui l'accorde.
  order_id uuid not null references game.shop_orders (id) on delete cascade,
  constraint entitlements_entitlement check (entitlement in ('patron')),
  constraint entitlements_period check (ends_at > starts_at),
  constraint entitlements_once_per_order unique (order_id, entitlement)
);
create index if not exists entitlements_user_idx on game.entitlements (user_id, entitlement);

create table if not exists game.payment_notices (
  id uuid primary key default game.uuid_v7(),
  provider text not null,
  notice_id text not null,
  order_id uuid references game.shop_orders (id) on delete set null,
  kind text not null,
  -- `applied` : l'avis a réglé sa commande ; `ignored` : commande inconnue, déjà réglée, ou montant différent.
  outcome text not null,
  received_at timestamptz not null default now(),
  constraint payment_notices_provider check (provider in ('fake')),
  constraint payment_notices_notice check (notice_id ~ '^[A-Za-z0-9_-]{1,255}$'),
  constraint payment_notices_kind check (kind in ('payment.succeeded', 'payment.failed')),
  constraint payment_notices_outcome check (outcome in ('applied', 'ignored')),
  constraint payment_notices_once unique (provider, notice_id)
);

-- Une commande s'ouvre maintenant ; elle ne change ensuite qu'une fois, ouverte vers payée ou en échec, datée par la base.
create or replace function game.guard_shop_order() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.status <> 'open' or new.created_at is distinct from now() or new.settled_at is not null then
      raise exception 'an order opens now' using errcode = 'restrict_violation';
    end if;
    return new;
  end if;
  if (new.id, new.user_id, new.offer_id, new.price_cents, new.grants, new.duration_days, new.provider, new.created_at)
     is distinct from (old.id, old.user_id, old.offer_id, old.price_cents, old.grants, old.duration_days, old.provider,
                       old.created_at) then
    raise exception 'an order keeps its terms' using errcode = 'restrict_violation';
  end if;
  if old.status <> 'open' or new.status = 'open' then
    raise exception 'an order is settled once' using errcode = 'restrict_violation', constraint = 'shop_orders_settled_once';
  end if;
  new.settled_at := now();
  return new;
end $$;
revoke execute on function game.guard_shop_order() from public, anon, authenticated, oikos_service;
drop trigger if exists shop_orders_guard on game.shop_orders;
create trigger shop_orders_guard before insert or update on game.shop_orders
  for each row execute function game.guard_shop_order();

-- Un droit naît maintenant, dans la transaction qui paie sa commande, pour son compte et parmi ses droits, jusqu'à la
-- fin de la durée qu'elle a vendue.
create or replace function game.guard_entitlement() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  paid game.shop_orders;
begin
  if tg_op = 'UPDATE' then
    raise exception 'an entitlement does not change' using errcode = 'restrict_violation';
  end if;
  select * into paid from game.shop_orders o where o.id = new.order_id;
  if paid.status is distinct from 'paid' or paid.settled_at is distinct from now() or paid.user_id <> new.user_id
     or not new.entitlement = any (paid.grants) or new.starts_at is distinct from now()
     or new.ends_at is distinct from now() + paid.duration_days * interval '1 day' then
    raise exception 'an entitlement is granted by the order paid now'
      using errcode = 'check_violation', constraint = 'entitlements_from_paid_order';
  end if;
  return new;
end $$;
revoke execute on function game.guard_entitlement() from public, anon, authenticated, oikos_service;
drop trigger if exists entitlements_guard on game.entitlements;
create trigger entitlements_guard before insert or update on game.entitlements
  for each row execute function game.guard_entitlement();

-- Un avis est reçu maintenant et ne change plus.
drop trigger if exists payment_notices_immutable on game.payment_notices;
create trigger payment_notices_immutable before update of provider, notice_id, kind, outcome, received_at
  on game.payment_notices for each row execute function game.forbid_change();

-- Droits : le compte lit ses commandes et ses droits ; le service ouvre et règle les commandes, accorde les droits,
-- garde les avis ; personne d'autre n'écrit, et rien ne se supprime hors de l'effacement du compte.
alter table game.shop_orders enable row level security;
alter table game.entitlements enable row level security;
alter table game.payment_notices enable row level security;
revoke all on game.shop_orders, game.entitlements, game.payment_notices
  from public, anon, authenticated, oikos_service;
grant select (id, user_id, offer_id, price_cents, status, created_at, settled_at) on game.shop_orders to authenticated;
grant select (id, user_id, entitlement, starts_at, ends_at, order_id) on game.entitlements to authenticated;
grant select on game.shop_orders, game.entitlements, game.payment_notices to oikos_service;
grant insert (user_id, offer_id, price_cents, grants, duration_days, provider) on game.shop_orders to oikos_service;
grant update (status) on game.shop_orders to oikos_service;
grant insert (user_id, entitlement, ends_at, order_id) on game.entitlements to oikos_service;
grant insert (provider, notice_id, order_id, kind, outcome) on game.payment_notices to oikos_service;
drop policy if exists shop_orders_read_own on game.shop_orders;
create policy shop_orders_read_own on game.shop_orders for select to authenticated
  using (user_id = (select auth.uid()));
drop policy if exists entitlements_read_own on game.entitlements;
create policy entitlements_read_own on game.entitlements for select to authenticated
  using (user_id = (select auth.uid()));
drop policy if exists service_all on game.shop_orders;
create policy service_all on game.shop_orders for all to oikos_service using (true) with check (true);
drop policy if exists service_all on game.entitlements;
create policy service_all on game.entitlements for all to oikos_service using (true) with check (true);
drop policy if exists service_all on game.payment_notices;
create policy service_all on game.payment_notices for all to oikos_service using (true) with check (true);

-- Lectures du compte, sous les règles par ligne (vues créées une fois, ADR 0006).
do $do$
begin
  if to_regclass('public.my_shop_orders') is null then
    create view public.my_shop_orders with (security_invoker = true) as
      select id, offer_id, price_cents, status, created_at, settled_at from game.shop_orders;
  end if;
  if to_regclass('public.my_entitlements') is null then
    create view public.my_entitlements with (security_invoker = true) as
      select entitlement, starts_at, ends_at, order_id from game.entitlements;
  end if;
end $do$;
revoke all on public.my_shop_orders, public.my_entitlements from public, anon, authenticated, oikos_service, service_role;
grant select on public.my_shop_orders, public.my_entitlements to authenticated;

-- Avis mal signés, comptés par heure comme les refus avant exécution, sans contenu ni identité (Vigie, 15). Chaque
-- contrainte n'est remplacée que si elle ignore encore la valeur : une migration future qui l'élargit reste intacte.
do $do$
begin
  if not exists (select 1 from pg_constraint where conrelid = 'telemetry.api_refusals'::regclass
                   and conname = 'api_refusals_kind_check' and pg_get_constraintdef(oid) like '%''payment_notice''%') then
    alter table telemetry.api_refusals drop constraint if exists api_refusals_kind_check;
    alter table telemetry.api_refusals add constraint api_refusals_kind_check
      check (kind in ('command', 'admin_read', 'payment_notice'));
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'telemetry.api_refusals'::regclass
                   and conname = 'api_refusals_reason_check' and pg_get_constraintdef(oid) like '%''bad_signature''%') then
    alter table telemetry.api_refusals drop constraint if exists api_refusals_reason_check;
    alter table telemetry.api_refusals add constraint api_refusals_reason_check
      check (reason in ('unauthenticated', 'payload_too_large', 'rate_limited', 'forbidden', 'bad_signature'));
  end if;
end $do$;
