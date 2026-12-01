-- Règlement des décrets de conflit et fin des conflits (docs/specs/06-cites-politique-communaute.md, 6.3 et 6.5 ; ticket
-- 741). Un décret de conflit adopté passe une fois à `applied`, avec son effet écrit dans la même transaction (migration
-- 701), ou devient caduc (`lapsed`) ; il n'a pas de jour de règlement. Un conflit finit une fois, par la clôture.
-- Rejouable : la garde des décrets reprend sa dernière définition (migration 601) en l'étendant ; elle ne change pas pour
-- les autres modèles, et le code précédent ne règle aucun décret de conflit.

-- Un décret de conflit peut devenir caduc, sans jour de règlement.
do $$
begin
  if not exists (select 1 from pg_constraint
                 where conrelid = 'game.decrees'::regclass and conname = 'decrees_settled'
                   and pg_get_constraintdef(oid) like '%''conflict_peace''%') then
    alter table game.decrees drop constraint if exists decrees_settled;
    alter table game.decrees add constraint decrees_settled check (
      (settled_day is not null)
        = (model in ('public_works', 'festival', 'league_contribution') and status in ('applied', 'lapsed'))
      and (status <> 'lapsed'
           or model in ('public_works', 'festival', 'league_contribution',
                        'league_found', 'league_join', 'league_admit', 'league_leave',
                        'conflict_declare', 'conflict_peace')));
  end if;
end $$;
-- Chaque déclaration et chaque fin ne sont annoncées qu'une fois, même si l'étape était jouée deux fois.
create unique index if not exists domain_events_conflict_declared_once on game.domain_events ((payload ->> 'conflictId'))
  where type = 'ConflictDeclared';
create unique index if not exists domain_events_conflict_ended_once on game.domain_events ((payload ->> 'conflictId'))
  where type = 'ConflictEnded';

-- Fin d'un conflit : une fois, maintenant, par la clôture en cours (jour pas encore enregistré) ; au terme de ses jours, ou
-- par la paix, sous le décret appliqué maintenant d'une cité d'un camp, quand une cité de l'autre camp a aussi appliqué
-- le sien. Rien d'autre ne change.
create or replace function game.guard_conflict_end() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  peace game.decrees;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('close:' || new.world_id::text, 0));
  if (new.id, new.world_id, new.kind, new.declaration_decree_id, new.declaring_city_id, new.declaring_league_id,
      new.target_city_id, new.target_league_id, new.effect_bps, new.start_day, new.end_day, new.declared_at)
     is distinct from (old.id, old.world_id, old.kind, old.declaration_decree_id, old.declaring_city_id,
      old.declaring_league_id, old.target_city_id, old.target_league_id, old.effect_bps, old.start_day, old.end_day,
      old.declared_at)
     or old.ended_at is not null or new.ended_at is distinct from now() then
    raise exception 'a conflict ends once, now' using errcode = 'restrict_violation';
  end if;
  if exists (select 1 from game.daily_closes c where c.world_id = new.world_id and c.game_day >= new.ended_day) then
    raise exception 'a conflict ends by the close in progress' using errcode = 'restrict_violation';
  end if;
  if new.outcome = 'expired' then
    if new.ended_day < new.end_day then
      raise exception 'a conflict expires at the close of its last day' using errcode = 'restrict_violation';
    end if;
    return new;
  end if;
  select * into peace from game.decrees d where d.id = new.peace_decree_id;
  if peace.model is distinct from 'conflict_peace' or peace.status is distinct from 'applied'
     or peace.applied_at is distinct from now() or lower(peace.params ->> 'conflictId') is distinct from new.id::text
     or not exists (
       select 1 from game.conflict_sides mine
       join game.conflict_sides theirs on theirs.conflict_id = mine.conflict_id and theirs.side <> mine.side
       join game.decrees d on d.city_id = theirs.city_id and d.model = 'conflict_peace' and d.status = 'applied'
         and lower(d.params ->> 'conflictId') = new.id::text
       where mine.conflict_id = new.id and mine.city_id = peace.city_id) then
    raise exception 'a conflict ends in peace when each camp has applied a peace decree'
      using errcode = 'check_violation', constraint = 'conflicts_peace_decrees';
  end if;
  return new;
end;
$$;
revoke execute on function game.guard_conflict_end() from public, anon, authenticated, oikos_service;
drop trigger if exists conflicts_end_guard on game.conflicts;
create trigger conflicts_end_guard before update on game.conflicts
  for each row execute function game.guard_conflict_end();
grant update (ended_at, ended_day, outcome, peace_decree_id) on game.conflicts to oikos_service;

-- Garde des décrets (migration 601), plus le règlement d'un décret de conflit : appliqué une fois, maintenant, avec son
-- effet écrit dans la transaction (le conflit déclaré ; la paix d'une cité d'un camp d'un conflit en cours), ou caduc ;
-- une déclaration caduque n'a pas de conflit. Sans jour de règlement.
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
    if new.model in ('conflict_declare', 'conflict_peace') then
      if new.settled_day is not null
         or new.applied_at is distinct from (case when new.status = 'applied' then now() end) then
        raise exception 'a conflict decree is settled once, now' using errcode = 'restrict_violation';
      end if;
      effect := case new.model
        when 'conflict_declare' then exists (select 1 from game.conflicts c where c.declaration_decree_id = new.id)
        else exists (select 1 from game.conflicts c
                     join game.conflict_sides s on s.conflict_id = c.id and s.city_id = new.city_id
                     where c.id = case when new.params ->> 'conflictId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                                       then (new.params ->> 'conflictId')::uuid end
                       and c.world_id = new.world_id and c.ended_at is null) end;
      if new.status = 'applied' and not effect
         or new.status = 'lapsed' and new.model = 'conflict_declare' and effect then
        raise exception 'a conflict decree is applied with its effect, and lapses without one'
          using errcode = 'restrict_violation';
      end if;
      return new;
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
