-- Revenu public des PNJ : la forme entière de son écriture (docs/specs/05-economie.md, 5.5 ; 12-modele-donnees.md ;
-- ticket 1096, relecture #1093). Le contrôle de la migration 1300 ne regardait que ses débits : sous le rôle de
-- service, une écriture `npc.public_income` qui débite son robinet et crédite la trésorerie d'une maison, sans bourse,
-- passait ; et des lignes ajoutées dans la même transaction, après un contrôle forcé (`set constraints all immediate`),
-- à une écriture déjà contrôlée, aussi. Comme `bank.*` (migration 9941) et `nemesis.fine` (migration 201), le
-- contrôle porte désormais sur l'écriture entière : exactement deux lignes, le débit du robinet
-- `faucet_npc_public_income` de son monde et le crédit de la bourse des PNJ de la cité de sa clé (`meta.cityId`).
-- Le déclencheur ne change pas : il part à chaque ligne de crédit, et une ligne ajoutée après coup en amène toujours
-- une (une ligne n'est jamais nulle, l'écriture s'équilibre, migration 4). Une écriture d'une autre transaction est
-- close (migration 400).
-- Rejouable (`create or replace`) ; compatible avec le code précédent, dont la clôture, le tick de demande et les
-- jeux d'essai écrivent déjà cette forme. Un déclencheur ne relit pas le grand livre existant : rien à valider.

-- Le reste de la fonction est celui de la migration 1300.
create or replace function game.check_npc_purse_payer() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  entry game.ledger_entries;
  moved record;
  payer_house uuid;
  unpaid_city uuid;
begin
  if tg_relid <> 'game.ledger_lines'::regclass then
    raise exception '% only runs on game.ledger_lines', tg_name using errcode = 'insufficient_privilege';
  end if;
  select * into entry from game.ledger_entries e where e.id = new.entry_id;
  if entry.kind = 'npc.public_income' then
    select count(*) as lines,
           count(*) filter (where l.amount < 0 and a.kind = 'system' and a.world_id = entry.world_id
                              and a.system_key = 'faucet_npc_public_income') as faucet,
           count(*) filter (where l.amount > 0 and a.npc_purse and a.world_id = entry.world_id
                              and a.city_id::text = entry.meta ->> 'cityId') as purse
      into moved
      from game.ledger_lines l join game.accounts a on a.id = l.account_id
      where l.entry_id = entry.id;
    if moved.lines <> 2 or moved.faucet <> 1 or moved.purse <> 1 then
      raise exception 'NPC public income entry % moves its amount from its faucet to the NPC purse of its city, in two lines',
        entry.id using errcode = 'check_violation';
    end if;
    return null;
  end if;
  if entry.kind is null or not (entry.kind like 'upkeep.%' or entry.kind like 'lodging.%') then
    return null;
  end if;
  -- La maison payeuse : nulle si l'écriture est débitée de plusieurs comptes, ou d'un compte qui n'est pas une trésorerie.
  select case when count(distinct l.account_id) = 1 and bool_and(a.kind = 'house') then (array_agg(a.house_id))[1] end
    into payer_house
    from game.ledger_lines l join game.accounts a on a.id = l.account_id
    where l.entry_id = entry.id and l.amount < 0;
  select a.city_id into unpaid_city
    from game.ledger_lines l join game.accounts a on a.id = l.account_id
    where l.entry_id = entry.id and l.amount > 0 and a.npc_purse
      and not exists (select 1 from game.sites s where s.house_id = payer_house and s.city_id = a.city_id)
    order by a.city_id
    limit 1;
  if unpaid_city is not null then
    raise exception 'the NPC purse of city % is paid wages and lodging only by the treasury of a house with a site there',
      unpaid_city using errcode = 'check_violation';
  end if;
  return null;
end;
$$;
revoke execute on function game.check_npc_purse_payer() from public, anon, authenticated, oikos_service;
