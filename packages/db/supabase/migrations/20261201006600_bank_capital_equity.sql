-- Banques de joueurs : un retrait de capital ne prend jamais la monnaie des déposants (docs/specs/05-economie.md, 5.4 ;
-- 12-modele-donnees.md ; ticket 1402, relevé par la relecture de #1100).
-- Jusqu'ici, seule la commande bornait un retrait de capital (`bank.capital_out`), à la réserve exigée : au-dessus d'elle,
-- le banquier reprenait aussitôt la part des dépôts que la réserve ne garde pas.
-- Désormais, la base refuse toute ligne qui débite le coffre d'une banque par une écriture `bank.capital_out` si, après
-- elle, le coffre et le principal encore dû des prêts en cours de la banque (`loans`, état `active`) ne couvrent plus les
-- dépôts qu'elle doit, intérêts crédités compris : ses fonds propres ne deviennent jamais négatifs.
-- Un prêt en défaut (maritime, #731) ou soldé ne compte pas ; les intérêts d'un prêt, pas encore gagnés, non plus.
-- La réserve exigée, qui dépend de la configuration, reste bornée par la commande et par le moteur : la base ne lit pas la
-- version que lit une clôture rattrapée, et un capital minimal relevé ne doit pas faire échouer une clôture.
-- Le contrôle part après l'insertion de chaque ligne, sans report possible, après la mise à jour du solde du coffre
-- (`ledger_lines_apply`, ordre alphabétique) : il lit le coffre que cette ligne vient de débiter, verrouillé par elle
-- jusqu'à la fin de la transaction, si bien que deux retraits concurrents ne passent pas tous deux sur le même solde.
-- Dépôts et prêts ne bougent que sous le verrou de l'agora, que tiennent les commandes et le moteur.
-- Ce contrôle immédiat ne suffit pas seul : dans une même transaction, l'écriture d'un dépôt insérée avant son mouvement
-- (ou le prêt avant les lignes de son décaissement) fausse les dépôts dus (ou les prêts) qu'il lit. La même fonction se
-- rejoue donc à la validation (déclencheur de contrainte différé), sur l'état final de la transaction, pour chaque ligne
-- de retrait de capital : les écritures de banque y ont leur mouvement ou leur prêt, que leurs propres contrôles différés
-- exigent. Limite connue : un `set constraints` qui nomme ce seul contrôle le fait partir avant la fin de la transaction,
-- comme tout contrôle différé (migration 6200) ; le service ne le fait pas, et `set constraints all` ferait partir aussi
-- le contrôle de l'écriture de dépôt sans mouvement, qui la refuse. À la validation, le rôle lu est celui de la session à
-- cet instant, que le service ne quitte pas.
-- Seul le propriétaire de la table y échappe (migrations, jeux d'essai, exploitant), comme pour la garde des robinets
-- (migration 6200) : il peut de toute façon retirer le déclencheur. Le service ne voit aucun coffre (règle `service_all`) :
-- la fonction s'exécute donc au nom de son propriétaire, sans droit d'exécution pour le service, et reconnaît le rôle qui
-- insère la ligne au rôle pris par la session (`set role`, l'option `role` de la connexion des services), à défaut à
-- celui de la session elle-même.
-- Rejouable (`create or replace`, `drop trigger if exists`) ; compatible avec le code précédent, qui écrit les mêmes
-- écritures : un retrait qu'il laisserait passer au-delà des fonds propres échoue, sans rien écrire, et le prélèvement
-- d'une liturgie (#1029) ne prend déjà que le coffre au-delà des dépôts dus.
-- Un déclencheur ne relit pas le grand livre existant : rien à valider.

create or replace function game.check_bank_capital_equity() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  vault game.accounts;
  entry_kind text;
  lent bigint;
  owed bigint;
begin
  if tg_relid <> 'game.ledger_lines'::regclass or tg_when <> 'AFTER' or tg_op <> 'INSERT' then
    raise exception '% only runs after an insert on game.ledger_lines', tg_name using errcode = 'insufficient_privilege';
  end if;
  if new.amount >= 0
     or coalesce(nullif(pg_catalog.current_setting('role', true), 'none'), session_user)
        = (select pg_catalog.pg_get_userbyid(c.relowner) from pg_catalog.pg_class c where c.oid = tg_relid) then
    return null;
  end if;
  select * into vault from game.accounts a where a.id = new.account_id and a.bank_id is not null;
  if vault.id is null then
    return null;
  end if;
  select e.kind into entry_kind from game.ledger_entries e where e.id = new.entry_id;
  if entry_kind is distinct from 'bank.capital_out' then
    return null;
  end if;
  select coalesce(sum(o.principal - o.principal_repaid), 0) into lent
    from game.loans o where o.bank_id = vault.bank_id and o.status = 'active';
  select coalesce(sum(x.balance), 0) into owed from game.bank_deposits x where x.bank_id = vault.bank_id;
  if vault.balance + lent < owed then
    raise exception 'capital leaves the vault of bank % only within its equity (vault % and loans % for deposits %)',
      vault.bank_id, vault.balance, lent, owed
      using errcode = 'check_violation', constraint = 'bank_capital_within_equity';
  end if;
  return null;
end;
$$;
revoke execute on function game.check_bank_capital_equity() from public, anon, authenticated, oikos_service;

-- Nommé pour partir après la mise à jour du solde (`ledger_lines_apply`) : il lit le coffre débité par la ligne.
drop trigger if exists ledger_lines_bank_capital_equity on game.ledger_lines;
create trigger ledger_lines_bank_capital_equity after insert on game.ledger_lines
  for each row when (new.amount < 0) execute function game.check_bank_capital_equity();
-- Rejoué à la validation, sur l'état final de la transaction.
drop trigger if exists ledger_lines_bank_capital_equity_on_commit on game.ledger_lines;
create constraint trigger ledger_lines_bank_capital_equity_on_commit after insert on game.ledger_lines
  deferrable initially deferred
  for each row when (new.amount < 0) execute function game.check_bank_capital_equity();
