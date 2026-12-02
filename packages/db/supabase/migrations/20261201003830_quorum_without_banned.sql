-- Quorum sans les comptes exclus (docs/specs/06-cites-politique-communaute.md, 6.3 et 6.4 ; ticket 1101, point 6).
-- Une maison dont le compte est exclu (exclusion validée, en vigueur, 15.4) ne vote plus, mais restait comptée au quorum
-- des décrets et des ostracismes de sa cité : une exclusion étant définitive, les citoyens exclus s'y accumulaient, et
-- le quorum devenait plus difficile à atteindre à chaque exclusion.
-- Décision (6.3) : le quorum se compte sur les citoyens devenus citoyens avant la fin du vote dont le compte n'est pas
-- exclu à la fin du vote. Une maison suspendue reste comptée : une suspension finit, comme pour les liturgies (6.4).
-- L'instant est la fin du vote, fixée à la proposition ou à l'ouverture : une exclusion validée, ou levée, après elle
-- ne change pas le décompte, que le moteur et la garde font donc à l'identique, même à des instants différents.
--
-- Gardes des décrets (migration 702) et des ostracismes (migration 9221) reprises à l'identique, sauf le corps
-- électoral. Rejouable (`create or replace`).
-- Compatibilité avec le code précédent (règle 9) : son moteur compte encore les exclus. La clôture d'un monde tient en une
-- transaction, et un déploiement peut revenir à la version précédente après la migration (`infra/deploy.sh`) : refuser
-- son décompte bloquerait toutes les clôtures du monde, pas seulement quelques secondes. La garde admet donc, pour
-- l'instant, l'un ou l'autre corps électoral, avec ou sans les exclus, et exige que l'issue suive celui qui est écrit.
-- Le ticket #1414 la resserre sur le seul corps sans exclus, une fois en service le moteur qui les écarte
-- (`decreeTally`, `ostracismTally`).

-- Une maison est-elle exclue à un instant : le compte qui la tient a une exclusion validée en cours (comme la garde des
-- liturgies, migration 9720). Une maison sans compte (PNJ) ne l'est jamais.
create or replace function game.house_banned(p_house_id uuid, p_at timestamptz) returns boolean
language sql stable
set search_path = ''
as $$
  select exists (select 1 from game.houses h join admin.sanctions x on x.user_id = h.user_id
                 where h.id = p_house_id and x.kind = 'ban' and x.validated_by is not null
                   and x.starts_at <= p_at and (x.ends_at is null or x.ends_at > p_at));
$$;
revoke execute on function game.house_banned(uuid, timestamptz) from public, anon, authenticated;
grant execute on function game.house_banned(uuid, timestamptz) to oikos_service;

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

create or replace function game.guard_ostracism() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  electorate integer;
  electorate_all integer;
  ballots integer;
  first_house uuid;
  first_votes integer;
  second_votes integer;
  expected text;
begin
  if tg_op = 'INSERT' then
    if new.opened_at is distinct from now() or new.tallied_at is not null then
      raise exception 'an ostracism opens now, untallied' using errcode = 'restrict_violation';
    end if;
    if not exists (select 1 from game.decrees d
                   where d.id = new.decree_id and d.model = 'ostracism' and d.status = 'adopted'
                     and d.city_id = new.city_id and d.world_id = new.world_id) then
      raise exception 'an ostracism is opened by an adopted decree of its city'
        using errcode = 'check_violation', constraint = 'ostracisms_decree_adopted';
    end if;
    return new;
  end if;
  if (new.id, new.world_id, new.city_id, new.decree_id, new.opened_at, new.voting_closes_at, new.quorum_bps,
      new.ostracism_days)
     is distinct from (old.id, old.world_id, old.city_id, old.decree_id, old.opened_at, old.voting_closes_at,
      old.quorum_bps, old.ostracism_days) then
    raise exception 'an ostracism is immutable' using errcode = 'restrict_violation';
  end if;
  if old.tallied_at is not null or new.tallied_at is distinct from now() then
    raise exception 'an ostracism is tallied once, now' using errcode = 'restrict_violation';
  end if;
  if now() < old.voting_closes_at then
    raise exception 'an ostracism is tallied after its vote' using errcode = 'restrict_violation';
  end if;
  select count(*) into ballots from game.ostraca o where o.ostracism_id = new.id;
  select count(*) filter (where not game.house_banned(c.house_id, new.voting_closes_at)), count(*)
    into electorate, electorate_all from game.citizenships c
  where c.city_id = new.city_id and c.status = 'citizen' and c.since < new.voting_closes_at;
  -- Transition (#1414) : le corps du moteur d'avant, exclus compris, est admis ; l'issue suit le corps écrit.
  if new.electorate in (electorate, electorate_all) then
    electorate := new.electorate;
  end if;
  select o.target_house_id, count(*) into first_house, first_votes from game.ostraca o
  where o.ostracism_id = new.id group by o.target_house_id order by count(*) desc limit 1;
  select count(*) into second_votes from game.ostraca o
  where o.ostracism_id = new.id group by o.target_house_id order by count(*) desc offset 1 limit 1;
  expected := case when ballots::bigint * 10000 < new.quorum_bps::bigint * electorate then 'no_quorum'
                   when first_house is null or first_votes = second_votes then 'tie'
                   else 'ostracized' end;
  if (new.ballots, new.electorate, new.outcome, new.ostracized_house_id)
     is distinct from (ballots, electorate, expected, case when expected = 'ostracized' then first_house end) then
    raise exception 'an ostracism tally follows its ostraca' using errcode = 'restrict_violation';
  end if;
  -- Fin : après la fin du vote (contrainte, vraie aussi pour une clôture rattrapée en retard), au plus
  -- `ostracism_days` jours de jeu après le dépouillement.
  if new.ends_at > now() + (new.ostracism_days + 1) * interval '1 day' then
    raise exception 'an ostracism lasts its days' using errcode = 'restrict_violation';
  end if;
  return new;
end;
$$;
revoke execute on function game.guard_ostracism() from public, anon, authenticated, oikos_service;
