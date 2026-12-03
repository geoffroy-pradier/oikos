-- Règlement de la contribution du trésor d'une ligue à un conflit, et son compte au score (docs/specs/06-cites-politique-
-- communaute.md, 6.3 et 6.5 ; 05-economie.md, 5.5 ; ticket 1230). Un décret `league_conflict_contribution` adopté passe
-- une fois à `applied`, avec sa contribution (migration 5010) écrite dans la même transaction, ou à `lapsed` sans elle ;
-- sans jour de règlement, comme un décret de ligue ou de conflit. Le score d'un camp compte désormais les contributions
-- des ligues : contrôle à la validation d'une contribution de maison et résolution.
-- Rejouable (`create or replace` aux signatures inchangées). Compatible avec le code précédent : il ne règle pas ce
-- modèle ; la garde des décrets (migration 3830) ne change pas pour les autres modèles, et, sans contribution de ligue,
-- le score d'un camp est celui d'avant.

-- Garde des décrets (migration 3830), plus le règlement d'une contribution de ligue à un conflit.
create or replace function game.guard_decree() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  votes_for integer;
  votes_against integer;
  electorate integer;
  electorate_all integer;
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
    -- Contribution de ligue à un conflit (#1230) : appliquée une fois, maintenant, avec sa contribution écrite dans la
    -- transaction (migration 5010), ou caduque sans elle ; sans jour de règlement.
    if new.model = 'league_conflict_contribution' then
      if new.settled_day is not null
         or new.applied_at is distinct from (case when new.status = 'applied' then now() end) then
        raise exception 'a league decree is settled once, now' using errcode = 'restrict_violation';
      end if;
      effect := exists (select 1 from game.league_conflict_contributions k where k.decree_id = new.id);
      if new.status = 'applied' and not effect or new.status = 'lapsed' and effect then
        raise exception 'a league contribution to a conflict is applied with its payment, and lapses without one'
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
  select count(*) filter (where not game.house_banned(c.house_id, new.voting_closes_at)), count(*)
    into electorate, electorate_all from game.citizenships c
  where c.city_id = new.city_id and c.status = 'citizen' and c.since < new.voting_closes_at;
  -- Transition (#1414) : le corps du moteur d'avant, exclus compris, est admis ; l'issue suit le corps écrit.
  if new.electorate in (electorate, electorate_all) then
    electorate := new.electorate;
  end if;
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

-- Contrôle à la validation d'une contribution de maison (migration 1310) : le score de son camp compte aussi les
-- contributions des ligues.
create or replace function game.check_conflict_contribution_settled() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('conflict_score:' || new.conflict_id::text, 0));
  if (select sum(c.value_oboles) from game.conflict_contributions c
      where c.conflict_id = new.conflict_id and c.side = new.side)
     + (select coalesce(sum(k.oboles), 0) from game.league_conflict_contributions k
        where k.conflict_id = new.conflict_id and k.side = new.side) > 9007199254740991 then
    raise exception 'the score of a camp stays a safe integer'
      using errcode = 'check_violation', constraint = 'conflict_contributions_camp_score';
  end if;
  if new.oboles > 0 and (
       select count(*) <> 2
         or count(*) filter (where a.kind = 'house' and a.house_id = new.house_id and l.amount = -new.oboles) <> 1
         or count(*) filter (where a.world_id = new.world_id and a.system_key = 'sink_conflict_contributions'
                               and l.amount = new.oboles) <> 1
       from game.ledger_lines l join game.accounts a on a.id = l.account_id where l.entry_id = new.ledger_entry_id) then
    raise exception 'a contribution pays its oboles to sink_conflict_contributions' using errcode = 'restrict_violation';
  end if;
  if (new.supplies_oboles > 0)
     <> exists (select 1 from game.stock_ledger s where s.conflict_contribution_id = new.id) then
    raise exception 'a contribution is worth its supplies, and only them' using errcode = 'restrict_violation';
  end if;
  if new.galleys_oboles
     <> coalesce((select sum(g.value_oboles) from game.conflict_galleys g where g.contribution_id = new.id), 0) then
    raise exception 'a contribution is worth its galleys, and only them' using errcode = 'restrict_violation';
  end if;
  return null;
end;
$$;

-- Résolution (migration 1320) : le score de chaque camp est la somme des valeurs des contributions de ses maisons et des
-- contributions des ligues à ce camp.
create or replace function game.guard_conflict_resolution() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  ended game.conflicts;
  declarer bigint;
  target bigint;
begin
  if new.created_at is distinct from now() then
    raise exception 'a conflict is resolved now' using errcode = 'restrict_violation';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('close:' || new.world_id::text, 0));
  if exists (select 1 from game.daily_closes c where c.world_id = new.world_id and c.game_day >= new.resolved_day) then
    raise exception 'a conflict is resolved before its close is recorded' using errcode = 'restrict_violation';
  end if;
  select * into ended from game.conflicts c where c.id = new.conflict_id;
  if ended.ended_at is distinct from now() or ended.ended_day is distinct from new.resolved_day
     or ended.outcome is distinct from new.outcome then
    raise exception 'a conflict is resolved by the close that ends it' using errcode = 'restrict_violation';
  end if;
  select coalesce(sum(value) filter (where side = 'declarer'), 0), coalesce(sum(value) filter (where side = 'target'), 0)
    into declarer, target
  from (select side, value_oboles as value from game.conflict_contributions where conflict_id = new.conflict_id
        union all
        select side, oboles from game.league_conflict_contributions where conflict_id = new.conflict_id) camp;
  if (new.declarer_score, new.target_score) is distinct from (declarer, target)
     or new.winner_side is distinct from (case when new.outcome = 'peace' or declarer = target then null
                                               when declarer > target then 'declarer' else 'target' end) then
    raise exception 'a conflict is won by the camp of the highest score, at its term'
      using errcode = 'check_violation', constraint = 'conflict_resolutions_scores';
  end if;
  if new.ledger_entry_id is not null and not exists (
       select 1 from game.ledger_entries e
       where e.id = new.ledger_entry_id and e.kind = 'conflict.tribute' and e.created_xact = pg_catalog.pg_current_xact_id()
         and e.meta ->> 'conflictId' = new.conflict_id::text) then
    raise exception 'a tribute is paid by its own entry' using errcode = 'restrict_violation';
  end if;
  return new;
end;
$$;
