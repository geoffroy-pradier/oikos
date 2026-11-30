-- Forme exacte d'une dépense du trésor (relecture Fable D7, point B1 ; ticket 1099). La garde des migrations 170, 1110 et
-- 9941 ne partait que sur une ligne débitrice et sortait dès que son compte n'était pas un trésor : des lignes ajoutées
-- à une écriture `city.public_works` ou `city.festival` (dans la même transaction après des contrôles forcés, ou un
-- second débit au plus égal au montant voté) n'en faisaient rien relire. Désormais, toute ligne d'une telle écriture,
-- quel que soit son signe, fait relire l'écriture entière, comme une écriture de banque : exactement deux lignes, le
-- débit du trésor de la cité du décret, d'au plus le montant voté, et le crédit du puits du modèle, dans la transaction
-- qui applique le décret. Rejouable ; le moteur écrit déjà cette forme, dans cette transaction.
create or replace function game.check_treasury_debit() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  treasury_city uuid;
  purse boolean;
  entry game.ledger_entries;
  decree game.decrees;
begin
  if tg_relid <> 'game.ledger_lines'::regclass then
    raise exception '% only runs on game.ledger_lines', tg_name using errcode = 'insufficient_privilege';
  end if;
  select a.city_id, a.npc_purse into treasury_city, purse from game.accounts a
    where a.id = new.account_id and a.kind = 'treasury' and a.bank_id is null;
  select * into entry from game.ledger_entries e where e.id = new.entry_id;
  if entry.kind in ('city.public_works', 'city.festival') then
    if entry.meta ->> 'decreeId' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      select * into decree from game.decrees d where d.id = (entry.meta ->> 'decreeId')::uuid;
    end if;
    -- Un décret appliqué maintenant (`applied_at` n'est posé qu'à l'application, contrainte `decrees_applied`) ; nul sans décret.
    if decree.applied_at is distinct from now()
       or entry.kind <> 'city.' || decree.model
       or (select count(*) <> 2
             or count(*) filter (where l.amount < 0 and a.kind = 'treasury' and not a.npc_purse and a.bank_id is null
                                   and a.city_id = decree.city_id
                                   and -l.amount <= (decree.params ->> 'amountOboles')::bigint) <> 1
             or count(*) filter (where l.amount > 0 and a.kind = 'system' and a.world_id = decree.world_id
                                   and a.system_key = case decree.model when 'public_works' then 'sink_public_works'
                                                                         else 'sink_festivals' end) <> 1
           from game.ledger_lines l join game.accounts a on a.id = l.account_id where l.entry_id = entry.id) then
      raise exception 'the treasury of city % pays only the spending of its applied decrees',
        coalesce(decree.city_id, treasury_city) using errcode = 'check_violation';
    end if;
    return null;
  end if;
  if treasury_city is null or new.amount > 0 then
    return null;
  end if;
  if purse then
    if entry.kind <> 'npc.purchase' or not exists (select 1 from game.trades t where t.ledger_entry_id = entry.id) then
      raise exception 'the NPC purse of city % pays only NPC purchases', treasury_city using errcode = 'check_violation';
    end if;
    return null;
  end if;
  raise exception 'the treasury of city % pays only the spending of its applied decrees', treasury_city
    using errcode = 'check_violation';
end;
$$;
revoke execute on function game.check_treasury_debit() from public, anon, authenticated, oikos_service;
-- Toute ligne : la fonction écarte d'elle-même les crédits hors d'une écriture de dépense.
drop trigger if exists ledger_lines_treasury_debit on game.ledger_lines;
create constraint trigger ledger_lines_treasury_debit after insert on game.ledger_lines
  deferrable initially deferred for each row execute function game.check_treasury_debit();
