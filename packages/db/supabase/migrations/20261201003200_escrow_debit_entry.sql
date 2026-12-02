-- Garde des débits du séquestre relue à chaque ligne de l'écriture (docs/specs/05-economie.md, 5.3 ;
-- docs/specs/12-modele-donnees.md ; ticket 1095, relecture #1093). La garde de la migration 36 ne partait que sur
-- la ligne qui débite le séquestre : sous le rôle de service, forcer les contrôles différés entre deux instructions
-- (`set constraints all immediate`) la validait, et des lignes ajoutées ensuite à la même écriture, d'une trésorerie
-- à une autre, n'étaient plus relues par elle.
-- Comme le règlement des échanges (migration 42, §3), toute ligne d'une écriture qui débite un séquestre refait
-- désormais le contrôle complet de chaque séquestre débité. Un contrôle par ligne, borné par la taille de l'écriture.
-- Rejouable (`create or replace`, `drop ... if exists`) ; le code en place respecte déjà ces règles, et les
-- messages de refus restent ceux de la migration 36.

-- Un séquestre ne paie que deux choses : un échange dont l'ordre d'achat est de sa maison (le contrôle du
-- règlement, migrations 35 et 42, vérifie alors à qui va la monnaie), ou un retour à la trésorerie de sa maison
-- (écriture dont toutes les autres lignes sont des débits de ce séquestre ou des crédits de cette trésorerie).
create or replace function game.check_escrow_debit() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  escrow_house uuid;
begin
  if tg_relid <> 'game.ledger_lines'::regclass then
    raise exception '% only runs on game.ledger_lines', tg_name using errcode = 'insufficient_privilege';
  end if;
  -- Chaque séquestre que l'écriture débite, quelle que soit la ligne qui déclenche le contrôle.
  for escrow_house in
    select distinct a.house_id from game.ledger_lines l join game.accounts a on a.id = l.account_id
     where l.entry_id = new.entry_id and l.amount < 0 and a.kind = 'escrow'
  loop
    continue when exists (select 1 from game.trades t join game.orders b on b.id = t.buy_order_id
                          where t.ledger_entry_id = new.entry_id and b.house_id = escrow_house);
    if exists (select 1 from game.ledger_lines l join game.accounts a on a.id = l.account_id
               where l.entry_id = new.entry_id
                 and not (a.house_id = escrow_house
                          and ((a.kind = 'escrow' and l.amount < 0) or (a.kind = 'house' and l.amount > 0)))) then
      raise exception 'escrow of house % pays only for its own trades or back to its own treasury', escrow_house
        using errcode = 'check_violation';
    end if;
  end loop;
  return null;
end;
$$;
revoke execute on function game.check_escrow_debit() from public, anon, authenticated, oikos_service;

-- Sur toute ligne, plus seulement sur les débits : une ligne de trésorerie ajoutée après le contrôle forcé du débit
-- du séquestre relance ce contrôle.
drop trigger if exists ledger_lines_escrow_debit on game.ledger_lines;
create constraint trigger ledger_lines_escrow_debit after insert on game.ledger_lines
  deferrable initially deferred
  for each row execute function game.check_escrow_debit();
