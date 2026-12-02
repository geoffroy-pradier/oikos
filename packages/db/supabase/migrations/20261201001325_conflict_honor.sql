-- Timè des contributeurs d'un conflit (docs/specs/04-systemes-gestion.md, 4.1 ; 06-cites-politique-communaute.md, 6.5 ;
-- ticket 742). Motif `conflict_contribution` : un gain, une fois par maison et par conflit, pour la première contribution
-- de la maison au conflit que la clôture en cours résout (même transaction que la résolution, migration 1320), au jour de
-- la résolution, avant que cette clôture soit enregistrée. Rejouable (`create or replace`, signature inchangée) ; compatible avec le code
-- précédent, qui n'écrit pas ce motif.

-- Timè : la migration 0603, plus le motif `conflict_contribution`.
create or replace function game.guard_honor_movement() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.created_at is distinct from now() then
    raise exception 'a Timè movement is written now' using errcode = 'restrict_violation';
  end if;
  if new.reason = 'archon_term' then
    if new.amount < 0 then
      raise exception 'a completed archon term raises Timè' using errcode = 'restrict_violation';
    end if;
    perform 1 from game.offices o
    where o.id = new.reference and o.house_id = new.house_id and o.world_id = new.world_id and o.ends_at <= now();
    if not found then
      raise exception 'an archon term is credited to its house once ended' using errcode = 'restrict_violation';
    end if;
  elsif new.reason = 'liturgy_performed' then
    if new.amount < 0 then
      raise exception 'a performed liturgy raises Timè' using errcode = 'restrict_violation';
    end if;
    perform 1 from game.liturgies l
    where l.id = new.reference and l.house_id = new.house_id and l.world_id = new.world_id
      and l.status = 'performed' and l.settled_at = now();
    if not found then
      raise exception 'a liturgy is credited to its house when performed' using errcode = 'restrict_violation';
    end if;
    return new;
  elsif new.reason = 'liturgy_evaded' then
    if new.amount > 0 then
      raise exception 'an evaded liturgy lowers Timè' using errcode = 'restrict_violation';
    end if;
    perform 1 from game.liturgies l
    where l.id = new.reference and l.house_id = new.house_id and l.world_id = new.world_id
      and l.status = 'assigned' and l.due_at <= now();
    if not found then
      raise exception 'an evaded liturgy is charged to its house once due' using errcode = 'restrict_violation';
    end if;
  elsif new.reason = 'loan_defaulted' then
    if new.amount > 0 then
      raise exception 'a defaulted loan lowers Timè' using errcode = 'restrict_violation';
    end if;
    -- Passé en défaut ce jour-là, qu'il le reste ou que sa saisie l'ait soldé aussitôt (#729).
    perform 1 from game.loans o
    where o.id = new.reference and o.borrower_house_id = new.house_id and o.world_id = new.world_id
      and o.defaulted_day = new.game_day;
    if not found then
      raise exception 'a defaulted loan is charged to its borrower the day it defaults' using errcode = 'restrict_violation';
    end if;
  elsif new.reason = 'conflict_contribution' then
    if new.amount < 0 then
      raise exception 'a conflict contribution raises Timè' using errcode = 'restrict_violation';
    end if;
    -- La première contribution de la maison au conflit que la clôture en cours résout, au jour de cette résolution : une
    -- ligne par maison et par conflit.
    perform 1 from game.conflict_contributions c
    join game.conflict_resolutions r on r.conflict_id = c.conflict_id and r.created_at = now()
      and r.resolved_day = new.game_day
    where c.id = new.reference and c.house_id = new.house_id and c.world_id = new.world_id
      and not exists (select 1 from game.conflict_contributions f
                      where f.conflict_id = c.conflict_id and f.house_id = c.house_id and f.id < c.id);
    if not found then
      raise exception 'a conflict contribution is credited to its house once, when the conflict is resolved'
        using errcode = 'restrict_violation';
    end if;
  else
    raise exception 'unknown Timè reason' using errcode = 'restrict_violation';
  end if;
  -- Les motifs de la clôture : écrits avant que la clôture de leur jour, ou d'un jour postérieur, soit enregistrée.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('close:' || new.world_id::text, 0));
  if exists (select 1 from game.daily_closes c where c.world_id = new.world_id and c.game_day >= new.game_day) then
    raise exception using errcode = 'restrict_violation', message = case new.reason
      when 'archon_term' then 'an archon term is credited before its close is recorded'
      when 'liturgy_evaded' then 'an evaded liturgy is charged before its close is recorded'
      when 'conflict_contribution' then 'a conflict contribution is credited before its close is recorded'
      else 'a defaulted loan is charged before its close is recorded' end;
  end if;
  return new;
end;
$$;
revoke execute on function game.guard_honor_movement() from public, anon, authenticated, oikos_service;
