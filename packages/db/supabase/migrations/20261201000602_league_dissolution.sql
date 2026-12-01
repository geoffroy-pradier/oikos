-- Trésor d'une ligue dissoute (docs/specs/06-cites-politique-communaute.md, 6.5 ; ticket 738). Une cité qui quitte la
-- ligue ne reprend rien ; une ligue dissoute verse tout son trésor, par une écriture `league.dissolution`, à parts
-- égales aux trésors de ses dernières cités, celles que la dissolution fait sortir (`exit_reason = 'dissolved'`), à
-- l'obole inférieure, le reste à la cité hégémon si elle en est, sinon à la première d'entre elles par identifiant.
-- La cité dont le départ dissout la ligue n'en est pas : elle la quitte et ne reprend rien, sauf si elle en est
-- l'hégémon et qu'aucune autre ne reste (la fondatrice seule).
-- Rejouable (`create or replace`, index et déclencheurs recréés) ; le code précédent ne dissout aucune ligue qui ait un
-- trésor non nul, et n'écrit pas cette écriture.

-- Une ligue ne verse son trésor qu'une fois.
create unique index if not exists ledger_entries_league_dissolution_once on game.ledger_entries ((meta ->> 'leagueId'))
  where kind = 'league.dissolution';

-- À la validation. Une écriture `league.dissolution` nomme une ligue dissoute par la transaction ; elle débite son
-- trésor d'une ligne, du montant T, et crédite, d'une ligne chacun, les trésors des cités dont la part est non nulle :
-- ⌊T ÷ n⌋ pour chacune des n dernières cités, plus T mod n pour l'hégémon s'il en est, sinon pour la première d'entre
-- elles par identifiant, jamais pour une cité partie ; sans dernière cité, tout T à l'hégémon. Le contrôle porte sur
-- l'écriture entière et se rejoue pour chaque ligne qui lui est ajoutée. Une ligue dissoute par la transaction a, à la
-- validation, un trésor vide : la dissolution verse tout.
create or replace function game.check_league_dissolution() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  entry game.ledger_entries;
  league game.leagues;
  total bigint;
  cities integer;
  heir uuid;
  hegemon_last boolean;
  mismatched integer;
begin
  if tg_relid = 'game.leagues'::regclass then
    -- Verrou sur le compte, quel que soit son solde : une ligne qui l'écrirait encore attend la fin de ce contrôle, et
    -- le solde est relu ensuite.
    perform 1 from game.accounts a where a.league_id = new.id for update;
    if exists (select 1 from game.accounts a where a.league_id = new.id and a.balance <> 0) then
      raise exception 'a dissolved league pays out its whole treasury' using errcode = 'check_violation';
    end if;
    return null;
  elsif tg_relid = 'game.ledger_lines'::regclass then
    select * into entry from game.ledger_entries e where e.id = new.entry_id;
  elsif tg_relid = 'game.ledger_entries'::regclass then
    select * into entry from game.ledger_entries e where e.id = new.id;
  else
    raise exception '% only runs on the ledger and the leagues', tg_name using errcode = 'insufficient_privilege';
  end if;
  if entry.kind is distinct from 'league.dissolution' then
    return null;
  end if;
  if entry.meta ->> 'leagueId' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    select * into league from game.leagues l where l.id = (entry.meta ->> 'leagueId')::uuid and l.world_id = entry.world_id;
  end if;
  select -sum(l.amount) into total from game.ledger_lines l join game.accounts a on a.id = l.account_id
    where l.entry_id = entry.id and a.league_id = league.id;
  select count(*), min(m.city_id::text)::uuid, coalesce(bool_or(m.city_id = league.hegemon_city_id), false)
    into cities, heir, hegemon_last
    from game.league_members m where m.league_id = league.id and m.exit_reason = 'dissolved';
  -- Le reste va à l'hégémon s'il est parmi les dernières cités, sinon à la première d'entre elles par identifiant ;
  -- sans dernière cité, tout va à l'hégémon.
  heir := case when cities = 0 or hegemon_last then league.hegemon_city_id else heir end;
  -- Part attendue de chaque cité, et lignes de crédit : toute différence, ligne en trop ou ligne manquante, compte.
  with expected as (
    select c.city_id,
           (case when c.last then total / greatest(cities, 1) else 0 end)
             + (case when c.city_id = heir then total - total / greatest(cities, 1) * cities else 0 end)
             as share
    from (select m.city_id, true as last from game.league_members m
          where m.league_id = league.id and m.exit_reason = 'dissolved'
          union all
          select heir, false where cities = 0) c
  ), credited as (
    select a.city_id, sum(l.amount) as amount, count(*) as lines
    from game.ledger_lines l join game.accounts a on a.id = l.account_id
    where l.entry_id = entry.id and l.amount > 0 and a.kind = 'treasury' and not a.npc_purse and a.bank_id is null
      and a.league_id is null
    group by a.city_id
  )
  select count(*) into mismatched
  from expected x full join credited c on c.city_id = x.city_id
  where coalesce(x.share, 0) <> coalesce(c.amount, 0) or coalesce(c.lines, 1) <> 1;
  if league.dissolved_at is distinct from now() or total is null or total <= 0 or mismatched > 0
     or (select count(*) from game.ledger_lines l join game.accounts a on a.id = l.account_id
         where l.entry_id = entry.id and a.league_id = league.id) <> 1
     or exists (select 1 from game.ledger_lines l join game.accounts a on a.id = l.account_id
                where l.entry_id = entry.id and coalesce(a.league_id <> league.id, true)
                  and not (l.amount > 0 and a.kind = 'treasury' and not a.npc_purse and a.bank_id is null)) then
    raise exception 'a dissolved league shares its treasury out among its last cities, the rest to its hegemon'
      using errcode = 'check_violation';
  end if;
  return null;
end;
$$;
revoke execute on function game.check_league_dissolution() from public, anon, authenticated, oikos_service;

drop trigger if exists ledger_entries_league_dissolution on game.ledger_entries;
create constraint trigger ledger_entries_league_dissolution after insert on game.ledger_entries
  deferrable initially deferred for each row when (new.kind = 'league.dissolution')
  execute function game.check_league_dissolution();
-- Toute ligne d'une écriture de dissolution, insérée avec elle ou après : la fonction écarte les autres écritures.
drop trigger if exists ledger_lines_league_dissolution on game.ledger_lines;
create constraint trigger ledger_lines_league_dissolution after insert on game.ledger_lines
  deferrable initially deferred for each row execute function game.check_league_dissolution();
drop trigger if exists leagues_dissolved_empty on game.leagues;
create constraint trigger leagues_dissolved_empty after update on game.leagues
  deferrable initially deferred for each row when (new.dissolved_at is not null and old.dissolved_at is null)
  execute function game.check_league_dissolution();
