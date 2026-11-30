-- Forme exacte d'une écriture de liturgie (relecture Fable D12 ; ticket 1099). La garde du règlement (migration 9730)
-- ne lit l'écriture qu'à la mise à jour de la liturgie : une paire de lignes inverses ajoutée ensuite, dans la même
-- transaction, rendait l'argent à la maison alors que la liturgie restait réglée. Désormais, toute ligne d'une écriture
-- `liturgy.perform` ou `liturgy.levy`, quel que soit son signe, fait relire l'écriture entière à la validation, comme une
-- écriture de banque : une liturgie la porte, et elle a deux lignes exactement, de la trésorerie de sa maison au puits
-- `sink_liturgies`, du montant réglé.
-- Rejouable ; l'API et la clôture écrivent déjà cette forme, dans la transaction du règlement.
create or replace function game.check_liturgy_entry() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  entry game.ledger_entries;
  liturgy game.liturgies;
begin
  if tg_relid <> 'game.ledger_lines'::regclass then
    raise exception '% only runs on game.ledger_lines', tg_name using errcode = 'insufficient_privilege';
  end if;
  select * into entry from game.ledger_entries e where e.id = new.entry_id;
  if entry.kind not in ('liturgy.perform', 'liturgy.levy') then
    return null;
  end if;
  select * into liturgy from game.liturgies o where o.ledger_entry_id = entry.id;
  -- Sans liturgie qui la porte, aucune ligne ne convient. Sa nature et la liturgie qu'elle nomme sont lues par la garde
  -- du règlement, et une écriture ne change pas ; une ligne d'une autre transaction est refusée par la garde générale.
  if (select count(*) <> 2
         or count(*) filter (where a.kind = 'house' and a.house_id = liturgy.house_id and l.amount = -liturgy.paid) <> 1
         or count(*) filter (where a.world_id = liturgy.world_id and a.system_key = 'sink_liturgies'
                               and l.amount = liturgy.paid) <> 1
       from game.ledger_lines l join game.accounts a on a.id = l.account_id where l.entry_id = entry.id) then
    raise exception 'a liturgy is paid by its own entry, from its house treasury to sink_liturgies'
      using errcode = 'restrict_violation';
  end if;
  return null;
end;
$$;
revoke execute on function game.check_liturgy_entry() from public, anon, authenticated, oikos_service;
-- Toute ligne : la fonction écarte d'elle-même les autres écritures.
drop trigger if exists ledger_lines_liturgy_entry on game.ledger_lines;
create constraint trigger ledger_lines_liturgy_entry after insert on game.ledger_lines
  deferrable initially deferred for each row execute function game.check_liturgy_entry();
