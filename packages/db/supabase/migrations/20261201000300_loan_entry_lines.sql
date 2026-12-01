-- Écritures de prêt du Trésor du temple : leurs lignes sont relues à la validation (ticket 1018 ; ADR 0014).
-- Depuis la migration 400, une écriture validée est close : aucune ligne ne s'y ajoute dans une transaction ultérieure.
-- Restait la transaction qui la crée : les contrôles du décaissement et du remboursement (migrations 9910, 9911, 9921,
-- 0301, 0302) ne s'exécutent qu'à l'insertion du prêt ou du remboursement. Après un `set constraints ... immediate`, des
-- lignes équilibrées ajoutées ensuite à l'écriture, du robinet `faucet_temple_loans` à une maison par exemple, n'étaient
-- plus relues. Désormais, toute ligne d'une écriture `loan.temple_disburse`, `loan.repay` ou `loan.collect` fait relire
-- l'écriture entière à la validation, comme une écriture de banque ou de liturgie.
-- Rejouable (`create or replace`, déclencheur recréé) ; l'API et la clôture écrivent déjà cette forme, dans une seule
-- transaction.

-- Les lignes que `check_loan_disbursed` et `check_loan_repayment` lisent pour un prêt du temple (les dates, immuables,
-- restent à ces contrôles) : un décaissement a deux lignes, du robinet de son monde à la trésorerie de l'emprunteur, pour
-- le principal ; un remboursement (ou un prélèvement) a une ligne par montant non nul, de la trésorerie du payeur au puits
-- des intérêts et au robinet. Sans prêt ou remboursement du temple qui la porte, aucune ligne ne convient.
create or replace function game.check_loan_entry_lines() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  entry game.ledger_entries;
  lent game.loans;
  repayment game.loan_repayments;
  moved record;
begin
  if tg_relid <> 'game.ledger_lines'::regclass then
    raise exception '% only runs on game.ledger_lines', tg_name using errcode = 'insufficient_privilege';
  end if;
  select * into entry from game.ledger_entries e where e.id = new.entry_id;
  if entry.kind is null or entry.kind not in ('loan.temple_disburse', 'loan.repay', 'loan.collect') then
    return null;
  end if;
  if entry.kind = 'loan.temple_disburse' then
    select * into lent from game.loans o where o.disbursement_entry_id = entry.id;
  else
    select * into repayment from game.loan_repayments r where r.ledger_entry_id = entry.id;
    select * into lent from game.loans o where o.id = repayment.loan_id;
  end if;
  select count(*) as lines,
         coalesce(sum(l.amount) filter (where a.kind = 'house'
                                          and a.house_id = coalesce(repayment.house_id, lent.borrower_house_id)), 0)
           as treasury,
         coalesce(sum(l.amount) filter (where a.world_id = entry.world_id and a.system_key = 'sink_temple_interest'), 0)
           as interest,
         coalesce(sum(l.amount) filter (where a.world_id = entry.world_id and a.system_key = 'faucet_temple_loans'), 0)
           as principal
    into moved
    from game.ledger_lines l join game.accounts a on a.id = l.account_id
    where l.entry_id = entry.id;
  if lent.id is null or lent.lender <> 'temple' or lent.world_id <> entry.world_id
     or (entry.kind = 'loan.temple_disburse'
         and (moved.lines, moved.treasury, moved.interest, moved.principal)
             is distinct from (2::bigint, lent.principal::numeric, 0::numeric, -lent.principal::numeric))
     or (entry.kind <> 'loan.temple_disburse'
         and (entry.kind, entry.meta ->> 'loanId', moved.lines, moved.treasury, moved.interest, moved.principal)
             is distinct from ('loan.' || repayment.kind, repayment.loan_id::text,
                               1 + (repayment.interest > 0)::integer + (repayment.principal > 0)::integer,
                               -(repayment.interest + repayment.principal)::numeric, repayment.interest::numeric,
                               repayment.principal::numeric)) then
    raise exception 'a temple loan entry keeps the lines of the loan or repayment it settles'
      using errcode = 'restrict_violation';
  end if;
  return null;
end;
$$;
revoke execute on function game.check_loan_entry_lines() from public, anon, authenticated, oikos_service;
-- Toute ligne, insérée avec l'écriture ou après, même après un contrôle joué aussitôt : la fonction écarte d'elle-même
-- les autres écritures.
drop trigger if exists ledger_lines_loan_entry on game.ledger_lines;
create constraint trigger ledger_lines_loan_entry after insert on game.ledger_lines
  deferrable initially deferred for each row execute function game.check_loan_entry_lines();
