-- Garde de chaque robinet par nature d'écriture (docs/specs/05-economie.md, 5.5 ; 12-modele-donnees.md ; ticket 1384,
-- relevé pendant #1096). Aucune garde ne liait un robinet aux natures d'écriture qui le débitent : sous le rôle de
-- service, une écriture libre pouvait débiter un robinet et créditer une trésorerie, hors de toute mécanique.
-- Désormais, chaque robinet du catalogue n'est débité que par la liste fermée des natures de sa mécanique ; un robinet
-- sans liste, retiré (`faucet_npc_purchases`, #632) ou sans mécanique (`faucet_rewards`), n'est plus débité du tout.
-- La nature d'une écriture et le compte d'une ligne ne changent plus (migrations 12 et 400) : le contrôle part avant
-- l'insertion de chaque ligne qui débite, et non à la validation. Une ligne ajoutée après un contrôle forcé
-- (`set constraints all immediate`) passe donc par lui comme les autres ; `set constraints` ne le diffère pas.
-- Seul le propriétaire de la table y échappe (migrations, jeux d'essai, exploitant), comme pour la création d'un compte
-- système (migration 13) : il peut de toute façon retirer le déclencheur. Le rôle est celui qui insère la ligne.
-- La fonction s'exécute au nom de l'appelant, sans droit d'exécution pour le service (liste figée du test 012) : elle
-- lit le compte et l'écriture sous ses règles par ligne, qui montrent au service tous les comptes système.
-- Forme : chaque nature admise a déjà, ou n'a pas besoin, d'un contrôle de forme (5.5, 12) ; ce n'est pas l'objet ici.
-- Un robinet ajouté au catalogue sans nature ici n'est débité par aucune : il faut l'ajouter par une migration nouvelle.
-- Rejouable (`create or replace`, `drop trigger if exists`) ; compatible avec le code précédent, qui n'écrit ces
-- robinets que par leurs natures. Un déclencheur ne relit pas le grand livre existant : rien à valider.

create or replace function game.check_faucet_debit() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  faucet text;
  entry_kind text;
  admitted text[];
begin
  if tg_relid <> 'game.ledger_lines'::regclass or tg_when <> 'BEFORE' or tg_op <> 'INSERT' then
    raise exception '% only runs before an insert on game.ledger_lines', tg_name using errcode = 'insufficient_privilege';
  end if;
  if new.amount >= 0
     or current_user = (select pg_catalog.pg_get_userbyid(c.relowner) from pg_catalog.pg_class c where c.oid = tg_relid) then
    return new;
  end if;
  select a.system_key into faucet from game.accounts a
    where a.id = new.account_id and a.kind = 'system' and a.system_key like 'faucet\_%';
  if faucet is null then
    return new;
  end if;
  select e.kind into entry_kind from game.ledger_entries e where e.id = new.entry_id;
  admitted := case faucet
    when 'faucet_starting_grant' then array['house.starting_grant']
    when 'faucet_npc_house_grant' then array['npc_house.grant']
    when 'faucet_npc_public_income' then array['npc.public_income']
    when 'faucet_temple_loans' then array['loan.temple_disburse']
    when 'faucet_good_buyback' then array['admin.good_buyback']
    when 'faucet_merchant_purchases' then array['merchant.trade']
    when 'faucet_games_rewards' then array['games.reward']
    else array[]::text[]
  end;
  if entry_kind is null or not entry_kind = any (admitted) then
    raise exception 'faucet % is debited only by entries of kind %, not %', faucet,
      coalesce(nullif(array_to_string(admitted, ', '), ''), 'none'), coalesce(entry_kind, 'unknown')
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
revoke execute on function game.check_faucet_debit() from public, anon, authenticated, oikos_service;

-- Nommé pour partir après la garde d'une écriture close (`ledger_lines_open_entry`, ordre alphabétique) : une ligne
-- ajoutée à une écriture d'une autre transaction garde son refus d'avant.
drop trigger if exists ledger_lines_paid_by_faucet on game.ledger_lines;
create trigger ledger_lines_paid_by_faucet before insert on game.ledger_lines
  for each row when (new.amount < 0) execute function game.check_faucet_debit();
