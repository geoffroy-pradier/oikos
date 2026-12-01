-- Contribution d'une cité au trésor de sa ligue (docs/specs/06-cites-politique-communaute.md, 6.3 et 6.5 ; 05-economie.md,
-- 5.6 ; ticket 738). Le modèle de décret `league_contribution` (montant borné, ligue visée) se règle à la clôture comme
-- une dépense de la cité (migration 170) : appliqué avec son écriture `city.league_contribution`, du trésor de la cité au
-- trésor de la ligue (migration 600), ou caduc sans écriture, avec le jour de jeu de sa clôture.
-- Rejouable : les contraintes du catalogue gardent leur nom et ne sont remplacées que si elles ignorent le modèle ; la
-- garde des décrets et celle du trésor reprennent leur dernière définition (migrations 501 et 401) en l'étendant. Le
-- code précédent ne propose pas ce modèle et n'écrit pas cette écriture.

do $$
begin
  if not exists (select 1 from pg_constraint
                 where conrelid = 'game.decrees'::regclass and conname = 'decrees_model_check'
                   and pg_get_constraintdef(oid) like '%''league_contribution''%') then
    alter table game.decrees drop constraint if exists decrees_model_check;
    alter table game.decrees add constraint decrees_model_check
      check (model in ('market_tax_rate', 'port_dues', 'public_works', 'festival', 'ostracism',
                       'league_found', 'league_join', 'league_admit', 'league_leave', 'league_contribution'));
  end if;
  if not exists (select 1 from pg_constraint
                 where conrelid = 'game.decrees'::regclass and conname = 'decrees_settled'
                   and pg_get_constraintdef(oid) like '%''league_contribution''%') then
    alter table game.decrees drop constraint if exists decrees_settled;
    alter table game.decrees add constraint decrees_settled check (
      (settled_day is not null)
        = (model in ('public_works', 'festival', 'league_contribution') and status in ('applied', 'lapsed'))
      and (status <> 'lapsed'
           or model in ('public_works', 'festival', 'league_contribution',
                        'league_found', 'league_join', 'league_admit', 'league_leave')));
  end if;
end $$;
-- Une contribution n'est payée qu'une fois par décret.
create unique index if not exists ledger_entries_league_contribution_once on game.ledger_entries ((meta ->> 'decreeId'))
  where kind = 'city.league_contribution';

-- Garde des décrets (migration 501). Une dépense, contribution comprise, est appliquée avec une écriture de son modèle
-- (`city.<modèle>`) qui débite le trésor de sa cité, ni bourse, ni coffre, ni trésor de ligue, ou caduque sans écriture.
create or replace function game.guard_decree() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  votes_for integer;
  votes_against integer;
  electorate integer;
  adopted boolean;
  effect boolean;
begin
  if tg_op = 'INSERT' then
    if new.proposed_at is distinct from now() or new.status <> 'proposed' or new.tallied_at is not null then
      raise exception 'a decree is proposed now, untallied' using errcode = 'restrict_violation';
    end if;
    if not exists (select 1 from game.offices o
                   where o.id = new.office_id and o.office = 'archon' and o.city_id = new.city_id
                     and o.house_id = new.proposed_by and o.starts_at <= now() and now() < o.ends_at) then
      raise exception 'only the archon in office proposes' using errcode = 'check_violation', constraint = 'decrees_archon_only';
    end if;
    return new;
  end if;
  if (new.id, new.world_id, new.city_id, new.model, new.params, new.office_id, new.proposed_by, new.proposed_at,
      new.voting_closes_at, new.quorum_bps)
     is distinct from (old.id, old.world_id, old.city_id, old.model, old.params, old.office_id, old.proposed_by,
      old.proposed_at, old.voting_closes_at, old.quorum_bps) then
    raise exception 'a decree is immutable' using errcode = 'restrict_violation';
  end if;
  if old.status = 'adopted' and new.status in ('applied', 'lapsed') then
    if (new.tallied_at, new.electorate, new.votes_for, new.votes_against)
       is distinct from (old.tallied_at, old.electorate, old.votes_for, old.votes_against) then
      raise exception 'a decree is applied once, now' using errcode = 'restrict_violation';
    end if;
    if new.model in ('league_found', 'league_join', 'league_admit', 'league_leave') then
      if new.settled_day is not null
         or new.applied_at is distinct from (case when new.status = 'applied' then now() end) then
        raise exception 'a league decree is settled once, now' using errcode = 'restrict_violation';
      end if;
      effect := case new.model
        when 'league_join' then
          not exists (select 1 from game.league_members m where m.city_id = new.city_id and m.left_at is null)
             and exists (select 1 from game.leagues l
                         where l.id = case when new.params ->> 'leagueId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                                         then (new.params ->> 'leagueId')::uuid end
                           and l.world_id = new.world_id
                           and l.dissolved_at is null)
        when 'league_leave' then exists (select 1 from game.league_members m where m.exit_decree_id = new.id)
        -- Fondation ou admission : la cité est entrée par ce décret (la fondation a écrit sa ligue avant).
        else exists (select 1 from game.league_members m where m.entry_decree_id = new.id) end;
      if new.status = 'applied' and not effect
         or new.status = 'lapsed' and new.model <> 'league_join' and effect
         or new.status = 'lapsed' and exists (select 1 from game.leagues l where l.founding_decree_id = new.id) then
        raise exception 'a league decree is applied with its effect, and lapses without one'
          using errcode = 'restrict_violation';
      end if;
      return new;
    end if;
    if new.model in ('market_tax_rate', 'port_dues') then
      if new.status <> 'applied' or new.applied_at is distinct from now() or new.settled_day is not null then
        raise exception 'a decree is applied once, now' using errcode = 'restrict_violation';
      end if;
      return new;
    end if;
    if new.settled_day is null
       or new.applied_at is distinct from (case when new.status = 'applied' then now() end) then
      raise exception 'a spending decree is settled once, now, on its close' using errcode = 'restrict_violation';
    end if;
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('close:' || new.world_id::text, 0));
    if exists (select 1 from game.daily_closes c where c.world_id = new.world_id and c.game_day >= new.settled_day) then
      raise exception 'a spending decree is settled before its close is recorded' using errcode = 'restrict_violation';
    end if;
    -- Appliqué : une écriture de son modèle qui le désigne débite le trésor de sa cité. Caduc : aucune écriture.
    if (new.status = 'applied' and not exists (
          select 1 from game.ledger_entries e
          join game.ledger_lines l on l.entry_id = e.id join game.accounts a on a.id = l.account_id
          where e.kind = 'city.' || new.model and e.meta ->> 'decreeId' = new.id::text and l.amount < 0
            and a.kind = 'treasury' and not a.npc_purse and a.bank_id is null and a.league_id is null
            and a.city_id = new.city_id))
       or (new.status = 'lapsed' and exists (select 1 from game.ledger_entries e
          where e.kind in ('city.public_works', 'city.festival', 'city.league_contribution')
            and e.meta ->> 'decreeId' = new.id::text)) then
      raise exception 'a spending decree is applied with its payment, and lapses without one'
        using errcode = 'restrict_violation';
    end if;
    return new;
  end if;
  if old.status <> 'proposed' or new.status not in ('adopted', 'rejected') or new.tallied_at is distinct from now() then
    raise exception 'a decree is tallied once, now' using errcode = 'restrict_violation';
  end if;
  if now() < old.voting_closes_at then
    raise exception 'a decree is tallied after its vote' using errcode = 'restrict_violation';
  end if;
  select count(*) filter (where v.approve), count(*) filter (where not v.approve) into votes_for, votes_against
  from game.decree_votes v where v.decree_id = new.id;
  select count(*) into electorate from game.citizenships c
  where c.city_id = new.city_id and c.status = 'citizen' and c.since < new.voting_closes_at;
  adopted := (votes_for + votes_against)::bigint * 10000 >= new.quorum_bps::bigint * electorate
             and votes_for > votes_against;
  if (new.votes_for, new.votes_against, new.electorate, new.status)
     is distinct from (votes_for, votes_against, electorate, case when adopted then 'adopted' else 'rejected' end) then
    raise exception 'a decree tally follows its votes' using errcode = 'restrict_violation';
  end if;
  return new;
end;
$$;
revoke execute on function game.guard_decree() from public, anon, authenticated, oikos_service;

-- Forme exacte d'une dépense du trésor (migration 401), plus la contribution : exactement deux lignes, le débit du
-- trésor de la cité du décret, d'au plus le montant voté, et le crédit du puits du modèle, ou, pour une contribution,
-- du trésor de la ligue que le décret vise et que l'écriture nomme, dont la cité est membre à la validation ; dans la
-- transaction qui applique le décret. Un trésor de cité ne paie rien d'autre, hors des achats de sa bourse.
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
  league text;
begin
  if tg_relid <> 'game.ledger_lines'::regclass then
    raise exception '% only runs on game.ledger_lines', tg_name using errcode = 'insufficient_privilege';
  end if;
  select a.city_id, a.npc_purse into treasury_city, purse from game.accounts a
    where a.id = new.account_id and a.kind = 'treasury' and a.bank_id is null and a.league_id is null;
  select * into entry from game.ledger_entries e where e.id = new.entry_id;
  if entry.kind in ('city.public_works', 'city.festival', 'city.league_contribution') then
    if entry.meta ->> 'decreeId' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      select * into decree from game.decrees d where d.id = (entry.meta ->> 'decreeId')::uuid;
    end if;
    league := lower(decree.params ->> 'leagueId');
    -- Un décret appliqué maintenant (`applied_at` n'est posé qu'à l'application, contrainte `decrees_applied`) ; nul sans décret.
    if decree.applied_at is distinct from now()
       or entry.kind <> 'city.' || decree.model
       or (select count(*) <> 2
             or count(*) filter (where l.amount < 0 and a.kind = 'treasury' and not a.npc_purse and a.bank_id is null
                                   and a.league_id is null and a.city_id = decree.city_id
                                   and -l.amount <= (decree.params ->> 'amountOboles')::bigint) <> 1
             or count(*) filter (where l.amount > 0 and a.world_id = decree.world_id
                                   and case decree.model
                                     when 'league_contribution' then a.league_id::text = league
                                     else a.kind = 'system' and a.system_key = case decree.model
                                       when 'public_works' then 'sink_public_works' else 'sink_festivals' end end) <> 1
           from game.ledger_lines l join game.accounts a on a.id = l.account_id where l.entry_id = entry.id)
       or (decree.model = 'league_contribution'
           and (lower(entry.meta ->> 'leagueId') is distinct from league
                or not exists (select 1 from game.league_members m
                               where m.city_id = decree.city_id and m.left_at is null and m.league_id::text = league))) then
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
