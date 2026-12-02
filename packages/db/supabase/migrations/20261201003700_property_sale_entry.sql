-- Revente d'un bien : la forme entière de son écriture, contrôlée à la validation (docs/specs/04-systemes-gestion.md,
-- 4.5 ; 12-modele-donnees.md ; ticket 1097, relecture #1093).
-- Les gardes des migrations 120 (offre vendue) et 602 (bien cédé) refusent une écriture `property.sale` qui débite le
-- vendeur, mais seulement à l'instant où elles partent : une ligne ajoutée ensuite à la même écriture, après le
-- changement de propriétaire, n'était plus relue (un vendeur qui rend une part du prix à l'acheteur, par exemple).
-- Comme le séquestre (migration 3200) et le revenu public des PNJ (migration 3400), le contrôle différé de la vente
-- porte désormais sur l'écriture entière, et toute ligne d'une écriture `property.sale` qui règle une offre vendue le
-- relance : son seul débit est celui de la trésorerie de l'acheteur, nouveau propriétaire du bien, du prix exact de
-- l'offre. Les gardes immédiates restent : elles refusent plus tôt les cas qu'elles voient.
-- Rejouable (`create or replace`, `drop ... if exists`) ; compatible avec le code précédent, dont la revente
-- (`property.buyListed`) écrit déjà cette forme. Un déclencheur ne relit pas le grand livre existant : rien à valider.

-- La fonction de la migration 121, plus l'écriture entière et son appel depuis une ligne du grand livre.
create or replace function game.check_property_listing_settled() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  sale_entry uuid;
  listing game.property_listings;
  debits record;
begin
  if tg_table_name = 'leases' then
    if not exists (select 1 from game.property_listings o where o.id = new.listing_id and o.outcome = 'leased') then
      raise exception 'a lease closes its offer as leased in its transaction' using errcode = 'restrict_violation';
    end if;
    return null;
  end if;
  if tg_table_name = 'ledger_lines' then
    select e.id into sale_entry from game.ledger_entries e where e.id = new.entry_id and e.kind = 'property.sale';
    if sale_entry is null then
      return null;
    end if;
    -- Une écriture qui ne règle encore aucune offre sera contrôlée par la fermeture de celle-ci.
    select o.* into listing from game.property_listings o where o.ledger_entry_id = sale_entry and o.outcome = 'sold';
    if listing.id is null then
      return null;
    end if;
  else
    listing := new;
  end if;
  select count(*) as lines,
         count(*) filter (where a.kind = 'house' and a.house_id = p.owner_house_id and p.owner_house_id <> listing.house_id
                            and l.amount = -listing.price_oboles) as buyer
    into debits
    from game.ledger_lines l
    join game.accounts a on a.id = l.account_id
    join game.properties p on p.id = listing.property_id
    where l.entry_id = listing.ledger_entry_id and l.amount < 0;
  if debits.buyer = 0 then
    raise exception 'a sold listing hands its property to the buyer in its transaction' using errcode = 'restrict_violation';
  end if;
  if debits.lines <> 1 then
    raise exception 'a sale entry debits only its buyer, of the price' using errcode = 'restrict_violation';
  end if;
  return null;
end;
$$;
revoke execute on function game.check_property_listing_settled() from public, anon, authenticated, oikos_service;

-- Sur toute ligne : la fonction ne retient que celles d'une écriture `property.sale`.
drop trigger if exists ledger_lines_property_sale on game.ledger_lines;
create constraint trigger ledger_lines_property_sale after insert on game.ledger_lines
  deferrable initially deferred
  for each row execute function game.check_property_listing_settled();
