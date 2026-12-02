-- Abonnement Mécène (docs/specs/09-monetisation.md ; ADR 0015 ; ticket 752). La commande payée d'une offre à durée est
-- un abonnement : chaque avis de renouvellement du fournisseur (`renewal.succeeded`), gardé une fois par identifiant,
-- accorde une période de plus ; un renouvellement en échec (`renewal.failed`) n'accorde rien, et le droit finit à la fin
-- de la période payée. Le compte résilie par `shop.cancelSubscription` (`cancelled_at`) : son droit court jusqu'à sa fin,
-- et aucun renouvellement ne le prolonge plus. Deux périodes d'un même droit ne se recouvrent jamais : la base place
-- chacune après la fin de celle qui court, même vendue par une autre commande. Une commande en échec que le fournisseur
-- encaisse ensuite (`payment.failed` puis `payment.succeeded`) devient payée.
-- Rejouable (colonnes `if not exists`, fonctions à signature inchangée, contraintes, index et vue étendue recréés sous
-- condition). Compatible avec le code de #751 : il n'écrit ni `cancelled_at` ni `notice_id`, ni ces types d'avis, et le
-- droit qu'il demande, une période à compter de maintenant, est placé après celui qui court ; il écrit en lecture validée.

alter table game.shop_orders add column if not exists cancelled_at timestamptz;
alter table game.shop_orders drop constraint if exists shop_orders_cancelled;
alter table game.shop_orders add constraint shop_orders_cancelled
  check (cancelled_at is null or (status = 'paid' and duration_days is not null));

-- Le renouvellement qui accorde la période ; nul : la période vendue par le paiement de la commande.
alter table game.entitlements add column if not exists notice_id uuid references game.payment_notices (id);
alter table game.entitlements drop constraint if exists entitlements_once_per_order;
create unique index if not exists entitlements_once_per_order on game.entitlements (order_id, entitlement)
  where notice_id is null;
create unique index if not exists entitlements_once_per_notice on game.entitlements (notice_id, entitlement)
  where notice_id is not null;
create index if not exists entitlements_order_idx on game.entitlements (order_id);

do $do$
begin
  if not exists (select 1 from pg_constraint where conrelid = 'game.payment_notices'::regclass
                   and conname = 'payment_notices_kind' and pg_get_constraintdef(oid) like '%''renewal.failed''%') then
    alter table game.payment_notices drop constraint if exists payment_notices_kind;
    alter table game.payment_notices add constraint payment_notices_kind
      check (kind in ('payment.succeeded', 'payment.failed', 'renewal.succeeded', 'renewal.failed'));
  end if;
end $do$;

-- Une commande s'ouvre maintenant. Elle se règle ensuite une fois, ouverte vers payée ou en échec, et une commande en
-- échec peut encore être payée ; un abonnement payé se résilie une fois. Datée par la base.
create or replace function game.guard_shop_order() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.status <> 'open' or new.created_at is distinct from now() or new.settled_at is not null
       or new.cancelled_at is not null then
      raise exception 'an order opens now' using errcode = 'restrict_violation';
    end if;
    return new;
  end if;
  if (new.id, new.user_id, new.offer_id, new.price_cents, new.grants, new.duration_days, new.provider, new.created_at)
     is distinct from (old.id, old.user_id, old.offer_id, old.price_cents, old.grants, old.duration_days, old.provider,
                       old.created_at) then
    raise exception 'an order keeps its terms' using errcode = 'restrict_violation';
  end if;
  if new.cancelled_at is distinct from old.cancelled_at then
    if old.cancelled_at is not null or new.status is distinct from old.status then
      raise exception 'a subscription is cancelled once'
        using errcode = 'restrict_violation', constraint = 'shop_orders_cancelled_once';
    end if;
    new.cancelled_at := now();
    new.settled_at := old.settled_at;
    return new;
  end if;
  if not ((old.status = 'open' and new.status in ('paid', 'failed')) or (old.status = 'failed' and new.status = 'paid')) then
    raise exception 'an order is settled once' using errcode = 'restrict_violation', constraint = 'shop_orders_settled_once';
  end if;
  new.settled_at := now();
  return new;
end $$;
revoke execute on function game.guard_shop_order() from public, anon, authenticated, oikos_service;

-- Un droit naît maintenant, pour le compte de sa commande et parmi ses droits : de la commande payée dans la même
-- transaction, ou d'un renouvellement appliqué dans la même transaction à cet abonnement payé et non résilié. Le service
-- demande une période à compter de maintenant ; la base la place après la fin du même droit qui court, verrou pris par
-- compte et par droit pour que deux transactions ne lisent pas la même fin, en lecture validée seulement (la garde refuse
-- tout autre niveau d'isolement).
create or replace function game.guard_entitlement() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  paid game.shop_orders;
  renewal game.payment_notices;
  granted boolean;
  running timestamptz;
begin
  if tg_op = 'UPDATE' then
    raise exception 'an entitlement does not change' using errcode = 'restrict_violation';
  end if;
  -- La fin du droit qui court est relue après le verrou : seule la lecture validée la voit à jour.
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'an entitlement is granted under read committed isolation only, not %',
      current_setting('transaction_isolation') using errcode = 'invalid_transaction_state';
  end if;
  select * into paid from game.shop_orders o where o.id = new.order_id;
  if new.notice_id is null then
    granted := paid.status = 'paid' and paid.settled_at = now();
  else
    select * into renewal from game.payment_notices n where n.id = new.notice_id;
    granted := renewal.order_id = paid.id and renewal.kind = 'renewal.succeeded' and renewal.outcome = 'applied'
      and renewal.received_at = now() and paid.status = 'paid' and paid.cancelled_at is null
      and paid.duration_days is not null;
  end if;
  if not coalesce(granted, false) or paid.user_id <> new.user_id or not new.entitlement = any (paid.grants)
     or new.ends_at is distinct from now() + paid.duration_days * interval '1 day' then
    raise exception 'an entitlement is granted by the order paid now'
      using errcode = 'check_violation', constraint = 'entitlements_from_paid_order';
  end if;
  new.starts_at := now();
  if paid.duration_days is not null then
    -- Graine propre aux droits : aucun autre verrou consultatif du jeu (registre des commandes : graine 0) ne la partage.
    perform pg_advisory_xact_lock(hashtextextended('entitlement:' || new.user_id || ':' || new.entitlement, 752));
    -- Lu après le verrou : en lecture validée, la fin posée par la transaction qui le tenait est vue.
    select max(e.ends_at) into running from game.entitlements e
      where e.user_id = new.user_id and e.entitlement = new.entitlement;
    new.starts_at := greatest(now(), coalesce(running, now()));
    new.ends_at := new.starts_at + paid.duration_days * interval '1 day';
  end if;
  return new;
end $$;
revoke execute on function game.guard_entitlement() from public, anon, authenticated, oikos_service;

-- Le service résilie un abonnement et accorde les renouvellements ; le compte lit la date de sa résiliation.
grant update (cancelled_at) on game.shop_orders to oikos_service;
grant insert (notice_id) on game.entitlements to oikos_service;
grant select (cancelled_at) on game.shop_orders to authenticated;
-- Vue étendue une fois, en fin de liste, tant qu'elle ignore la colonne : une migration future qui l'étend encore reste
-- intacte au rejeu (ADR 0006).
do $do$
begin
  if not exists (select 1 from pg_attribute where attrelid = 'public.my_shop_orders'::regclass
                   and attname = 'cancelled_at' and not attisdropped) then
    create or replace view public.my_shop_orders with (security_invoker = true) as
      select id, offer_id, price_cents, status, created_at, settled_at, cancelled_at from game.shop_orders;
  end if;
end $do$;
revoke all on public.my_shop_orders from public, anon, authenticated, oikos_service, service_role;
grant select on public.my_shop_orders to authenticated;
