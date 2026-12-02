-- Remboursements de la boutique (docs/specs/09-monetisation.md ; ticket 754). Un remboursement passe par le fournisseur,
-- et son avis `payment.refunded` rembourse la commande payée, une fois (`refunded`, `refunded_at`). Dans la même
-- transaction, chaque période de droit de la commande est retirée (`revoked_at`) : elle finit maintenant, ou se réduit à
-- rien si elle n'avait pas commencé, et le cosmétique choisi d'un droit retiré est vidé. Rien ne se supprime ; rien ne
-- touche le grand livre ni les stocks.
-- Rejouable (`if not exists`, `create or replace` à signature inchangée, contraintes remplacées seulement si elles
-- ignorent encore le remboursement, vue étendue sous condition). Compatible avec le code précédent : il n'écrit ni ces
-- colonnes ni cet avis, et lit les périodes par leur début et leur fin.

alter table game.shop_orders add column if not exists refunded_at timestamptz;
alter table game.entitlements add column if not exists revoked_at timestamptz;

do $do$
begin
  if not exists (select 1 from pg_constraint where conrelid = 'game.shop_orders'::regclass
                   and conname = 'shop_orders_status' and pg_get_constraintdef(oid) like '%''refunded''%') then
    alter table game.shop_orders drop constraint if exists shop_orders_status;
    alter table game.shop_orders add constraint shop_orders_status
      check (status in ('open', 'paid', 'failed', 'refunded'));
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'game.shop_orders'::regclass
                   and conname = 'shop_orders_cancelled' and pg_get_constraintdef(oid) like '%''refunded''%') then
    alter table game.shop_orders drop constraint if exists shop_orders_cancelled;
    alter table game.shop_orders add constraint shop_orders_cancelled
      check (cancelled_at is null or (status in ('paid', 'refunded') and duration_days is not null));
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'game.payment_notices'::regclass
                   and conname = 'payment_notices_kind' and pg_get_constraintdef(oid) like '%''payment.refunded''%') then
    alter table game.payment_notices drop constraint if exists payment_notices_kind;
    alter table game.payment_notices add constraint payment_notices_kind check (kind in
      ('payment.succeeded', 'payment.failed', 'renewal.succeeded', 'renewal.failed', 'payment.refunded'));
  end if;
  -- Une période retirée avant d'avoir commencé se réduit à rien : début et fin à l'instant du retrait.
  if not exists (select 1 from pg_constraint where conrelid = 'game.entitlements'::regclass
                   and conname = 'entitlements_period' and pg_get_constraintdef(oid) like '%revoked_at%') then
    alter table game.entitlements drop constraint if exists entitlements_period;
    alter table game.entitlements add constraint entitlements_period
      check (ends_at > starts_at or (revoked_at is not null and ends_at = starts_at));
  end if;
end $do$;
alter table game.shop_orders drop constraint if exists shop_orders_refunded;
alter table game.shop_orders add constraint shop_orders_refunded check ((status = 'refunded') = (refunded_at is not null));

-- Une commande s'ouvre maintenant. Elle se règle ensuite une fois, ouverte vers payée ou en échec, et une commande en
-- échec peut encore être payée ; un abonnement payé se résilie une fois ; une commande payée se rembourse une fois, et
-- ne change plus. Datée par la base.
create or replace function game.guard_shop_order() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.status <> 'open' or new.created_at is distinct from now() or new.settled_at is not null
       or new.cancelled_at is not null or new.refunded_at is not null then
      raise exception 'an order opens now' using errcode = 'restrict_violation';
    end if;
    return new;
  end if;
  if (new.id, new.user_id, new.offer_id, new.price_cents, new.grants, new.duration_days, new.provider, new.created_at)
     is distinct from (old.id, old.user_id, old.offer_id, old.price_cents, old.grants, old.duration_days, old.provider,
                       old.created_at) then
    raise exception 'an order keeps its terms' using errcode = 'restrict_violation';
  end if;
  if old.status = 'refunded' or new.status = 'refunded' or new.refunded_at is distinct from old.refunded_at then
    if old.status <> 'paid' or new.status is distinct from 'refunded' or new.cancelled_at is distinct from old.cancelled_at then
      raise exception 'an order is refunded once, after its payment'
        using errcode = 'restrict_violation', constraint = 'shop_orders_refunded_once';
    end if;
    new.refunded_at := now();
    new.settled_at := old.settled_at;
    return new;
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

-- Un droit naît maintenant, pour le compte de sa commande et parmi ses droits (#751, #752 : insertion inchangée). Il ne
-- change ensuite qu'une fois : retiré par le remboursement de sa commande dans la même transaction, il finit maintenant,
-- ou se réduit à rien à l'instant du retrait s'il n'avait pas commencé. Le retrait prend le verrou des droits du compte
-- (graine 752) : un choix de cosmétique simultané l'attend, puis relit le droit (`guard_house_cosmetics`).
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
    if (new.id, new.user_id, new.entitlement, new.starts_at, new.ends_at, new.order_id, new.notice_id)
         is distinct from (old.id, old.user_id, old.entitlement, old.starts_at, old.ends_at, old.order_id, old.notice_id)
       or old.revoked_at is not null or new.revoked_at is null then
      raise exception 'an entitlement does not change' using errcode = 'restrict_violation';
    end if;
    select * into paid from game.shop_orders o where o.id = new.order_id;
    if paid.status is distinct from 'refunded' or paid.refunded_at is distinct from now() then
      raise exception 'an entitlement is revoked by the refund of its order now'
        using errcode = 'check_violation', constraint = 'entitlements_revoked_by_refund';
    end if;
    perform pg_advisory_xact_lock(hashtextextended('entitlement:' || new.user_id || ':' || new.entitlement, 752));
    new.revoked_at := now();
    new.starts_at := least(old.starts_at, now());
    new.ends_at := least(coalesce(old.ends_at, 'infinity'::timestamptz), now());
    return new;
  end if;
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
     or new.ends_at is distinct from now() + paid.duration_days * interval '1 day' or new.revoked_at is not null then
    raise exception 'an entitlement is granted by the order paid now'
      using errcode = 'check_violation', constraint = 'entitlements_from_paid_order';
  end if;
  new.starts_at := now();
  if paid.duration_days is not null then
    perform pg_advisory_xact_lock(hashtextextended('entitlement:' || new.user_id || ':' || new.entitlement, 752));
    select max(e.ends_at) into running from game.entitlements e
      where e.user_id = new.user_id and e.entitlement = new.entitlement;
    new.starts_at := greatest(now(), coalesce(running, now()));
    new.ends_at := new.starts_at + paid.duration_days * interval '1 day';
  end if;
  return new;
end $$;
revoke execute on function game.guard_entitlement() from public, anon, authenticated, oikos_service;

-- Un cosmétique se choisit parmi les droits en cours du compte (#753). Le verrou des droits du compte, pris dans l'ordre
-- des emplacements, ordonne le choix et le retrait d'un droit ; la fin est relue à l'heure de l'horloge, après le
-- verrou : un droit retiré par une transaction ouverte après celle-ci n'est plus en cours.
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
    perform pg_advisory_xact_lock(hashtextextended('entitlement:' || account || ':' || chosen, 752));
    if not exists (select 1 from game.entitlements e
                   where e.user_id = account and e.entitlement = chosen
                     and e.starts_at <= now() and (e.ends_at is null or e.ends_at > clock_timestamp())) then
      raise exception 'a cosmetic is chosen among the current entitlements of the account'
        using errcode = 'check_violation', constraint = 'house_cosmetics_owned';
    end if;
  end loop;
  new.updated_at := now();
  return new;
end $$;
revoke execute on function game.guard_house_cosmetics() from public, anon, authenticated, oikos_service;

-- Droits : le compte lit la date du remboursement de ses commandes et du retrait de ses droits ; le service retire.
grant update (revoked_at) on game.entitlements to oikos_service;
grant select (refunded_at) on game.shop_orders to authenticated;
grant select (revoked_at) on game.entitlements to authenticated;
do $do$
begin
  if not exists (select 1 from pg_attribute where attrelid = 'public.my_shop_orders'::regclass
                   and attname = 'refunded_at' and not attisdropped) then
    create or replace view public.my_shop_orders with (security_invoker = true) as
      select id, offer_id, price_cents, status, created_at, settled_at, cancelled_at, refunded_at from game.shop_orders;
  end if;
end $do$;
revoke all on public.my_shop_orders from public, anon, authenticated, oikos_service, service_role;
grant select on public.my_shop_orders to authenticated;
