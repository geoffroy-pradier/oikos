-- Prêt maritime : un seul prélèvement à l'arrivée par prêt et par voyage (docs/specs/05-economie.md, 5.4 ; ticket 731).
-- L'étape du tick `bottomryArrivals` écrit ce prélèvement par une écriture `bank.loan_repay` qui nomme le prêt et le
-- voyage (`meta`) ; elle n'en écrit pas un second, et la base le refuse aussi, même rejouée ou concurrente. Les
-- remboursements de la maison (`loan.repay`), de même nature d'écriture, ne nomment aucun voyage et restent libres.
-- Rejouable (`if not exists`) ; compatible avec le code précédent, qui n'écrit aucune écriture de ce genre.
create unique index if not exists ledger_entries_bottomry_arrival_once
  on game.ledger_entries ((meta ->> 'loanId'), (meta ->> 'voyageId'))
  where kind = 'bank.loan_repay' and meta ? 'voyageId';
