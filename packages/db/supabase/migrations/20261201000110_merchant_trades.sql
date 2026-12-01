-- Marché au prix affiché des marchands PNJ (docs/specs/08-ia.md, 8.1 ; 05-economie.md, 5.5 ; 12-modele-donnees.md ;
-- ticket 744). Quand le marchand achète, son robinet `faucet_merchant_purchases` paie la maison et le bien sort de son
-- stock vers l'extrémité `merchant_export` ; quand il vend, la maison paie son puits `sink_merchant_sales` et le bien
-- entre à son stock depuis `merchant_import`. Un marché est une écriture `merchant.trade` et un mouvement de stock
-- rattaché à son offre, pendant l'escale, au prix affiché, dans la limite de ce qui reste de l'offre.
-- Rejouable (`on conflict do nothing`, `if not exists`, contraintes posées si absentes, `create or replace`,
-- déclencheurs recréés) ; le code précédent n'écrit ni ces comptes, ni cette colonne, ni ces extrémités.

insert into game.system_account_kinds (key, allow_negative)
values ('faucet_merchant_purchases', true), ('sink_merchant_sales', false)
on conflict do nothing;

-- Un mouvement vers `merchant_export` ou depuis `merchant_import` est rattaché à une offre ; rien ne revient de
-- l'export ni ne part vers l'import. Qu'un mouvement d'une offre touche l'une de ces extrémités, et dans son sens, est
-- l'affaire de la garde ci-dessous. `not valid` : aucune ligne antérieure n'a d'offre ni ne touche ces extrémités.
alter table game.stock_ledger add column if not exists merchant_offer_id uuid;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'stock_ledger_merchant_offer_same_world'
                   and conrelid = 'game.stock_ledger'::regclass) then
    alter table game.stock_ledger add constraint stock_ledger_merchant_offer_same_world
      foreign key (merchant_offer_id, world_id) references game.merchant_offers (id, world_id);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'stock_ledger_merchant_one_way'
                   and conrelid = 'game.stock_ledger'::regclass) then
    alter table game.stock_ledger add constraint stock_ledger_merchant_one_way
      check (from_system is distinct from 'merchant_export' and to_system is distinct from 'merchant_import'
             and (merchant_offer_id is not null
                  or (to_system is distinct from 'merchant_export' and from_system is distinct from 'merchant_import')))
      not valid;
  end if;
end $$;
create index if not exists stock_ledger_merchant_offer_idx on game.stock_ledger (merchant_offer_id)
  where merchant_offer_id is not null;
-- Un marché, une écriture : deux mouvements ne se partagent pas l'écriture d'un marché.
create unique index if not exists stock_ledger_merchant_entry_once on game.stock_ledger (ledger_entry_id)
  where merchant_offer_id is not null;

-- Un mouvement d'une offre est un marché à son prix : de nature `merchant.trade`, rattaché à une écriture de même nature
-- créée par sa transaction, du bien de l'offre, dans le sens de l'offre, d'un stock de la cité de l'escale, pendant
-- l'escale ; sous le verrou de l'offre, ce qu'elle a déjà servi plus ce mouvement ne dépasse pas sa quantité, en READ
-- COMMITTED seulement. Au nom du propriétaire, quel que soit le rôle : ce que l'appelant peut lire n'y change rien.
create or replace function game.check_merchant_stock_movement() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  offer game.merchant_offers;
  visit game.merchant_visits;
  stock game.inventories;
  served bigint;
begin
  if tg_relid <> 'game.stock_ledger'::regclass then
    raise exception '% only runs on game.stock_ledger', tg_name using errcode = 'insufficient_privilege';
  end if;
  -- Le reste se relit sous le verrou de l'offre, une fois le marché concurrent validé : un instantané pris en début de
  -- transaction (REPEATABLE READ, SERIALIZABLE) ne le verrait pas. Ces niveaux sont refusés, en échec de sérialisation,
  -- que l'appelant peut rejouer en READ COMMITTED (même montage que `houses_one_per_account`, migration 750).
  if pg_catalog.current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'a merchant trade requires READ COMMITTED'
      using errcode = 'serialization_failure', schema = 'game', table = 'stock_ledger';
  end if;
  select * into offer from game.merchant_offers o where o.id = new.merchant_offer_id;
  select * into visit from game.merchant_visits v where v.id = offer.visit_id;
  select * into stock from game.inventories i where i.id = coalesce(new.from_inventory_id, new.to_inventory_id);
  if new.kind is distinct from 'merchant.trade' or new.good_id is distinct from offer.good_id
     or stock.city_id is distinct from visit.city_id
     or (offer.side = 'buy') is distinct from (new.to_system = 'merchant_export' and new.from_inventory_id is not null)
     or (offer.side = 'sell') is distinct from (new.from_system = 'merchant_import' and new.to_inventory_id is not null)
     or not exists (select 1 from game.ledger_entries e where e.id = new.ledger_entry_id and e.kind = 'merchant.trade'
                      and e.created_xact = pg_catalog.pg_current_xact_id()) then
    raise exception 'a merchant trade moves the good of its offer, its way, by its own entry' using errcode = 'restrict_violation';
  end if;
  if not (visit.starts_at <= now() and now() < visit.ends_at) then
    raise exception 'a merchant trades only during its visit' using errcode = 'restrict_violation';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('merchant_offer:' || offer.id::text, 0));
  select coalesce(sum(s.quantity), 0) into served from game.stock_ledger s where s.merchant_offer_id = offer.id;
  if served + new.quantity > offer.quantity then
    raise exception 'a merchant offer serves at most its quantity'
      using errcode = 'check_violation', constraint = 'merchant_offers_remaining';
  end if;
  return new;
end;
$$;
revoke execute on function game.check_merchant_stock_movement() from public, anon, authenticated, oikos_service;
drop trigger if exists stock_ledger_merchant_offer on game.stock_ledger;
create trigger stock_ledger_merchant_offer before insert on game.stock_ledger
  for each row when (new.merchant_offer_id is not null) execute function game.check_merchant_stock_movement();

-- Forme exacte de l'écriture d'un marché, relue à la validation à chaque ligne de toute écriture `merchant.trade`, quel
-- que soit son signe : un mouvement d'une offre la porte (un seul : index ci-dessus), et elle a deux lignes exactement,
-- la trésorerie de la maison du stock et le robinet (achat du marchand, la maison est créditée) ou le puits (vente, elle
-- est débitée) de son monde, du prix affiché × la quantité. Une écriture se crée avec ses lignes (migration 400) : un
-- mouvement posé après des contrôles forcés ne trouverait plus de ligne à y ajouter, et sans ligne l'écriture n'est pas
-- équilibrée.
create or replace function game.check_merchant_trade_entry() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  trade_entry uuid;
  moved game.stock_ledger;
  offer game.merchant_offers;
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
  due := offer.price_oboles * moved.quantity * case offer.side when 'buy' then 1 when 'sell' then -1 end;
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
drop trigger if exists ledger_lines_merchant_trade on game.ledger_lines;
create constraint trigger ledger_lines_merchant_trade after insert on game.ledger_lines
  deferrable initially deferred for each row execute function game.check_merchant_trade_entry();
