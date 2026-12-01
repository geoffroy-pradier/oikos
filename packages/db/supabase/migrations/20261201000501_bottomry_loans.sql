-- Prêt maritime : un prêt de banque garanti par son voyage (docs/specs/05-economie.md, 5.4 ; 12-modele-donnees.md ; #731).
-- Le prêt d'une offre à garantie `voyage` (migration 0500) naît dans la transaction du départ et nomme son voyage
-- (`voyage_id`, un prêt au plus par voyage) ; la base vérifie que c'est le voyage de l'offre, parti à l'instant même et
-- encore en mer : pas d'assurance prise après coup. Aucun bien de l'emprunteur n'est bloqué.
-- Rejouable (`if not exists`, contraintes conditionnelles, `create or replace`, vue étendue sous condition) ; compatible
-- avec le code précédent, qui n'écrit pas `voyage_id`.

alter table game.loans add column if not exists voyage_id uuid;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'loans_voyage_once') then
    alter table game.loans add constraint loans_voyage_same_world foreign key (voyage_id, world_id)
      references game.voyages (id, world_id);
    alter table game.loans add constraint loans_voyage_once unique (voyage_id);
    alter table game.loans add constraint loans_voyage_bank check (voyage_id is null or lender = 'bank');
  end if;
end $$;

-- La migration 0602, plus le voyage : un prêt maritime nomme le voyage de son offre, parti maintenant et encore en mer ;
-- un prêt gagé sur un stock ou un logement n'en nomme aucun.
create or replace function game.pledge_bank_loan_collateral() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  offer game.bank_loan_offers;
begin
  if tg_relid <> 'game.loans'::regclass then
    raise exception '% only runs on game.loans', tg_name using errcode = 'insufficient_privilege';
  end if;
  select * into offer from game.bank_loan_offers o where o.id = new.offer_id;
  if offer.collateral_kind = 'voyage' then
    if exists (select 1 from game.voyages v
               where v.id = new.voyage_id and v.house_id = new.borrower_house_id and v.ship_id = offer.collateral_ship_id
                 and v.from_city_id = offer.collateral_city_id and v.to_city_id = offer.collateral_to_city_id
                 and v.departed_at = now() and v.arrived_at is null) then
      return null;
    end if;
  elsif new.voyage_id is not null then
    null;
  elsif offer.collateral_kind = 'stock' then
    update game.inventories i set reserved = i.reserved + offer.collateral_quantity
      where i.house_id = new.borrower_house_id and i.city_id = offer.collateral_city_id
        and i.good_id = offer.collateral_good_id;
    if found then
      return null;
    end if;
  else
    perform 1 from game.properties p
      where p.id = offer.collateral_property_id and p.owner_house_id = new.borrower_house_id for update;
    if found and not game.property_pledged(offer.collateral_property_id, new.id) and not exists (
         select 1 from game.property_listings l where l.property_id = offer.collateral_property_id and l.closed_at is null)
       and not exists (
         select 1 from game.leases l join game.banks b on b.id = new.bank_id
         where l.property_id = offer.collateral_property_id and l.ended_at is null and l.tenant_house_id = b.house_id) then
      return null;
    end if;
  end if;
  raise exception 'a bank loan pledges collateral its borrower holds free' using errcode = 'check_violation',
    constraint = 'loans_collateral_free';
end;
$$;
revoke execute on function game.pledge_bank_loan_collateral() from public, anon, authenticated, oikos_service;

-- Le service nomme le voyage d'un prêt maritime ; l'emprunteur le lit, avec ce que la saisie ou l'annulation a remis.
grant insert (voyage_id) on game.loans to oikos_service;
grant select (voyage_id, written_off) on game.loans to authenticated;
do $do$
begin
  -- Prêts de la maison (migration 0304), plus leur voyage et le reste dû remis, en fin de colonnes.
  if not exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'my_loans' and column_name = 'voyage_id') then
    create or replace view public.my_loans with (security_invoker = true) as
      select id, world_id, lender, borrower_house_id as house_id, principal, rate_bps, term_days, interest, borrowed_day,
             due_day, due_at, principal_repaid, interest_repaid, outstanding, status, created_at, defaulted_day, bank_id,
             voyage_id, written_off
      from game.loans;
  end if;
end $do$;
