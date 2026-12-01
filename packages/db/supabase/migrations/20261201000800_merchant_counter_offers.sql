-- Contre-offres aux marchands PNJ (docs/specs/08-ia.md, 8.1 ; 05-economie.md, 5.5 ; ticket 745). Une contre-offre est
-- un tour de négociation d'une maison sur une offre en escale : son prix, sa quantité, la réserve que le marchand tenait
-- à ce tour (secrète), et sa réponse ; acceptée, elle porte l'écriture du marché, payé à son prix. Elle ne change
-- plus ensuite.
-- Rejouable (`if not exists`, contraintes posées si absentes, `create or replace` aux signatures inchangées,
-- déclencheurs et règles recréés) ; le code précédent n'écrit ni ne lit cette table, et le marché au prix affiché
-- qu'il écrit reste admis par la garde des écritures, recréée ici.

create table if not exists game.merchant_counter_offers (
  id uuid primary key default game.uuid_v7(),
  world_id uuid not null,
  house_id uuid not null,
  offer_id uuid not null,
  game_day integer not null,
  round integer not null check (round >= 1),
  quantity bigint not null check (quantity > 0),
  price_oboles bigint not null check (price_oboles > 0),
  reserve_oboles bigint not null check (reserve_oboles > 0),
  outcome text not null check (outcome in ('accepted', 'refused')),
  reply_oboles bigint check (reply_oboles > 0),
  ledger_entry_id uuid unique references game.ledger_entries (id),
  created_at timestamptz not null default now(),
  constraint merchant_counter_offers_round_once unique (house_id, offer_id, game_day, round),
  constraint merchant_counter_offers_offer_same_world foreign key (offer_id, world_id)
    references game.merchant_offers (id, world_id),
  constraint merchant_counter_offers_house_same_world foreign key (house_id, world_id)
    references game.houses (id, world_id),
  constraint merchant_counter_offers_outcome
    check ((outcome = 'accepted') = (ledger_entry_id is not null) and (outcome = 'refused' or reply_oboles is null))
);
create index if not exists merchant_counter_offers_offer_idx on game.merchant_counter_offers (offer_id, house_id);

-- Une contre-offre naît maintenant, pendant l'escale, au jour de jeu courant, au tour qui suit le dernier de cette
-- maison sur cette offre ce jour-là (relu sous le verrou de l'offre, en READ COMMITTED seulement, comme le reste d'une
-- offre). La réserve ne franchit pas le prix affiché dans le mauvais sens ; la réponse est acceptée si et seulement si
-- le prix tient dans la réserve ; un prix suivant reste entre le prix affiché et la réserve ; une contre-offre acceptée
-- porte une écriture de marché créée par sa transaction, qui paie la maison à son prix et dont le mouvement, déjà
-- posé, sert cette offre de sa quantité : même si les contrôles différés ont été forcés avant elle, elle ne peut pas
-- reprendre le marché d'une autre offre (la garde des écritures, plus bas, en vérifie la forme entière à la validation).
-- Au nom du propriétaire, quel que soit le rôle.
create or replace function game.guard_merchant_counter_offer() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  offer game.merchant_offers;
  visit game.merchant_visits;
  previous integer;
  favorable boolean;
begin
  if tg_relid <> 'game.merchant_counter_offers'::regclass then
    raise exception '% only runs on game.merchant_counter_offers', tg_name using errcode = 'insufficient_privilege';
  end if;
  if pg_catalog.current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'a counter-offer requires READ COMMITTED'
      using errcode = 'serialization_failure', schema = 'game', table = 'merchant_counter_offers';
  end if;
  select * into offer from game.merchant_offers o where o.id = new.offer_id;
  select * into visit from game.merchant_visits v where v.id = offer.visit_id;
  if new.created_at is distinct from now() or not (visit.starts_at <= now() and now() < visit.ends_at)
     or new.game_day is distinct from game.game_day_at(now()) then
    raise exception 'a counter-offer is made now, during the visit, on the current game day'
      using errcode = 'restrict_violation';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('merchant_offer:' || offer.id::text, 0));
  select count(*) into previous from game.merchant_counter_offers c
  where c.house_id = new.house_id and c.offer_id = new.offer_id and c.game_day = new.game_day;
  if new.round <> previous + 1 then
    raise exception 'a counter-offer follows the last round of the day' using errcode = 'restrict_violation';
  end if;
  favorable := case offer.side when 'buy' then new.price_oboles <= new.reserve_oboles
                               else new.price_oboles >= new.reserve_oboles end;
  if (offer.side = 'buy' and new.reserve_oboles < offer.price_oboles)
     or (offer.side = 'sell' and new.reserve_oboles > offer.price_oboles)
     or (new.outcome = 'accepted') is distinct from favorable
     or new.reply_oboles not between least(offer.price_oboles, new.reserve_oboles)
                                  and greatest(offer.price_oboles, new.reserve_oboles) then
    raise exception 'a merchant answers within his reserve, never past his posted price'
      using errcode = 'restrict_violation';
  end if;
  if new.ledger_entry_id is not null and not exists (
       select 1 from game.ledger_entries e join game.ledger_lines l on l.entry_id = e.id
       join game.accounts a on a.id = l.account_id
       where e.id = new.ledger_entry_id and e.kind = 'merchant.trade'
         and e.created_xact = pg_catalog.pg_current_xact_id() and a.kind = 'house' and a.house_id = new.house_id
         and l.amount = new.price_oboles * new.quantity * case offer.side when 'buy' then 1 else -1 end
         and exists (select 1 from game.stock_ledger s where s.ledger_entry_id = e.id
                       and s.merchant_offer_id = new.offer_id and s.quantity = new.quantity)) then
    raise exception 'an accepted counter-offer carries its own trade' using errcode = 'restrict_violation';
  end if;
  return new;
end;
$$;
revoke execute on function game.guard_merchant_counter_offer() from public, anon, authenticated, oikos_service;
drop trigger if exists merchant_counter_offers_guard on game.merchant_counter_offers;
create trigger merchant_counter_offers_guard before insert on game.merchant_counter_offers
  for each row execute function game.guard_merchant_counter_offer();

drop trigger if exists merchant_counter_offers_immutable on game.merchant_counter_offers;
create trigger merchant_counter_offers_immutable before update or delete on game.merchant_counter_offers
  for each row execute function game.forbid_change();
drop trigger if exists merchant_counter_offers_no_truncate on game.merchant_counter_offers;
create trigger merchant_counter_offers_no_truncate before truncate on game.merchant_counter_offers
  for each statement execute function game.forbid_change();
alter table game.merchant_counter_offers enable row level security;
revoke all on game.merchant_counter_offers from public, anon, authenticated, oikos_service;
grant select on game.merchant_counter_offers to oikos_service;
grant insert (world_id, house_id, offer_id, game_day, round, quantity, price_oboles, reserve_oboles, outcome,
              reply_oboles, ledger_entry_id)
  on game.merchant_counter_offers to oikos_service;
drop policy if exists service_all on game.merchant_counter_offers;
create policy service_all on game.merchant_counter_offers for all to oikos_service using (true) with check (true);

-- Forme exacte de l'écriture d'un marché (migration 20261201000110), au prix de la contre-offre acceptée qui la porte
-- s'il y en a une, de la même maison, de la même offre et de la même quantité que son mouvement ; au prix affiché
-- sinon.
create or replace function game.check_merchant_trade_entry() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  trade_entry uuid;
  moved game.stock_ledger;
  offer game.merchant_offers;
  counter game.merchant_counter_offers;
  house uuid;
  due bigint;
begin
  if tg_relid <> 'game.ledger_lines'::regclass then
    raise exception '% only runs on game.ledger_lines', tg_name using errcode = 'insufficient_privilege';
  end if;
  trade_entry := new.entry_id;
  if not exists (select 1 from game.ledger_entries e where e.id = trade_entry and e.kind = 'merchant.trade') then
    return null;
  end if;
  select * into moved from game.stock_ledger s where s.ledger_entry_id = trade_entry and s.merchant_offer_id is not null;
  select * into offer from game.merchant_offers o where o.id = moved.merchant_offer_id;
  select i.house_id into house from game.inventories i where i.id = coalesce(moved.from_inventory_id, moved.to_inventory_id);
  select * into counter from game.merchant_counter_offers c where c.ledger_entry_id = trade_entry;
  due := coalesce(counter.price_oboles, offer.price_oboles) * moved.quantity
         * case offer.side when 'buy' then 1 when 'sell' then -1 end;
  if counter.id is not null and (counter.offer_id is distinct from offer.id or counter.house_id is distinct from house
                                 or counter.quantity is distinct from moved.quantity) then
    due := null;
  end if;
  if due is null or (select count(*) <> 2
         or count(*) filter (where a.kind = 'house' and a.house_id = house and l.amount = due) <> 1
         or count(*) filter (where a.world_id = offer.world_id and l.amount = -due and a.system_key
                               = case offer.side when 'buy' then 'faucet_merchant_purchases' else 'sink_merchant_sales' end) <> 1
       from game.ledger_lines l join game.accounts a on a.id = l.account_id where l.entry_id = trade_entry) then
    raise exception 'a merchant trade is paid by its own entry, between the house treasury and the merchant, at the posted price'
      using errcode = 'restrict_violation';
  end if;
  return null;
end;
$$;
revoke execute on function game.check_merchant_trade_entry() from public, anon, authenticated, oikos_service;
