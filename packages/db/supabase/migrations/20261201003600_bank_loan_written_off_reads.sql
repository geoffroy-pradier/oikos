-- Prêt saisi : le reste dû remis se lit des deux côtés (docs/specs/05-economie.md, 5.4 ; 12-modele-donnees.md ; #1100).
-- La saisie (migration 0600) solde un prêt de banque (`status = 'repaid'`) en remettant son reste dû (`written_off`) :
-- l'emprunteur le lit dans `my_loans` depuis la migration 0501 ; la maison de la banque le lit désormais dans
-- `my_bank_loans`, en fin de colonnes, et distingue un prêt saisi (`written_off` > 0, `defaulted_day` posé) d'un prêt
-- remboursé.
-- Rejouable : la fonction et la vue, créées une fois par la migration 0304 (ADR 0006), gagnent leur colonne une fois ;
-- droits recréés. Compatible avec le code précédent, qui ne lit pas `my_bank_loans` et lirait les mêmes colonnes.

do $do$
begin
  if not exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'my_bank_loans' and column_name = 'written_off') then
    drop view if exists public.my_bank_loans;
    drop function if exists game.my_bank_loans();
    -- Prêts de la banque de la maison, au nom du propriétaire (migration 0304), plus le reste dû remis.
    create function game.my_bank_loans()
    returns table (
      id uuid, world_id uuid, bank_id uuid, borrower_house_id uuid, principal bigint, rate_bps integer, term_days integer,
      interest bigint, borrowed_day integer, due_day integer, due_at timestamptz, principal_repaid bigint,
      interest_repaid bigint, outstanding bigint, status text, defaulted_day integer, offer_id uuid,
      collateral_kind text, collateral_city_id uuid, collateral_good_id text, collateral_quantity bigint,
      collateral_property_id uuid, created_at timestamptz, written_off bigint
    )
    language sql stable security definer
    set search_path = ''
    as $body$
      select o.id, o.world_id, o.bank_id, o.borrower_house_id, o.principal, o.rate_bps, o.term_days, o.interest,
             o.borrowed_day, o.due_day, o.due_at, o.principal_repaid, o.interest_repaid, o.outstanding, o.status,
             o.defaulted_day, o.offer_id, f.collateral_kind, f.collateral_city_id, f.collateral_good_id,
             f.collateral_quantity, f.collateral_property_id, o.created_at, o.written_off
      from game.loans o
      join game.bank_loan_offers f on f.id = o.offer_id
      join game.banks b on b.id = o.bank_id
      where b.house_id in (select game.current_house_ids());
    $body$;
    create view public.my_bank_loans with (security_invoker = true) as select * from game.my_bank_loans();
  end if;
end $do$;
revoke all on function game.my_bank_loans() from public, anon, oikos_service;
grant execute on function game.my_bank_loans() to authenticated;
revoke all on public.my_bank_loans from public, anon;
grant select on public.my_bank_loans to authenticated;
