-- Une écriture validée est close (docs/specs/12-modele-donnees.md ; ticket 1099, relecture #1093) : une ligne du
-- grand livre ne s'insère que dans une écriture créée par la même transaction. Sans cela, le service pouvait ajouter,
-- dans une transaction ultérieure, des lignes à une écriture déjà validée, sans que les contrôles d'écriture entière
-- (séquestre, revenu public, prêts, dépenses du trésor) ne soient rejoués.
-- Rejouable ; le code précédent écrit toujours une écriture et ses lignes dans la même transaction.

-- Transaction qui a créé l'écriture : posée par la base, jamais par l'appelant. Identifiant sur 64 bits, qui ne se
-- recycle pas ; dans une sous-transaction, c'est celui de la transaction principale. Les écritures d'avant cette
-- migration n'en ont pas : elles sont toutes closes.
alter table game.ledger_entries add column if not exists created_xact xid8;

create or replace function game.stamp_ledger_entry_xact() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.created_xact := pg_catalog.pg_current_xact_id();
  return new;
end;
$$;
revoke execute on function game.stamp_ledger_entry_xact() from public, anon, authenticated, oikos_service;
drop trigger if exists ledger_entries_xact on game.ledger_entries;
create trigger ledger_entries_xact before insert on game.ledger_entries
  for each row execute function game.stamp_ledger_entry_xact();

-- À l'insertion de chaque ligne, quel que soit le rôle, sans report possible : `set constraints` n'y change rien.
-- Au nom du propriétaire, pour que ce que l'appelant peut lire n'y change rien.
create or replace function game.check_ledger_entry_open() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_relid <> 'game.ledger_lines'::regclass then
    raise exception '% only runs on game.ledger_lines', tg_name using errcode = 'insufficient_privilege';
  end if;
  if not exists (select 1 from game.ledger_entries e
                 where e.id = new.entry_id and e.created_xact = pg_catalog.pg_current_xact_id()) then
    raise exception 'ledger entry % is closed: a line joins only an entry of its own transaction', new.entry_id
      using errcode = 'restrict_violation';
  end if;
  return new;
end;
$$;
revoke execute on function game.check_ledger_entry_open() from public, anon, authenticated, oikos_service;
drop trigger if exists ledger_lines_open_entry on game.ledger_lines;
create trigger ledger_lines_open_entry before insert on game.ledger_lines
  for each row execute function game.check_ledger_entry_open();
