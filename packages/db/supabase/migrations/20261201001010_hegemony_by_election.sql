-- L'hégémonie d'une ligue passe aussi par élection (docs/specs/06-cites-politique-communaute.md, 6.5 ; ticket 739).
-- Garde des ligues (migration 500), plus un passage : à la cité qu'un dépouillement de l'élection de l'hégémon de la
-- ligue élit dans la transaction (migration 1000). Une égalité garde l'hégémon : rien ne change. À la validation, la cité
-- qu'un dépouillement élit est l'hégémon de sa ligue (déclencheur différé).
-- Rejouable ; compatible avec le code précédent, qui ne dépouille aucune élection de l'hégémon : la garde remplacée se
-- comporte alors comme avant.

-- Ligue : fondée maintenant par un décret adopté de sa cité hégémon, hors de toute ligue, sous le nom voté. Ensuite seuls
-- changent l'hégémon (l'élu d'un dépouillement de la transaction, ou le plus ancien membre restant si l'hégémon s'en va)
-- et la dissolution, une fois, sans membre.
create or replace function game.guard_league() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.founded_at is distinct from now() or new.dissolved_at is not null then
      raise exception 'a league is founded now' using errcode = 'restrict_violation';
    end if;
    if not exists (select 1 from game.decrees d
                   where d.id = new.founding_decree_id and d.model = 'league_found' and d.status = 'adopted'
                     and d.city_id = new.hegemon_city_id and d.world_id = new.world_id
                     and d.params ->> 'name' = new.name) then
      raise exception 'a league is founded by an adopted decree of its city'
        using errcode = 'check_violation', constraint = 'leagues_founding_decree';
    end if;
    if exists (select 1 from game.league_members m where m.city_id = new.hegemon_city_id and m.left_at is null) then
      raise exception 'a city is in one league at most' using errcode = 'check_violation', constraint = 'leagues_founder_free';
    end if;
    return new;
  end if;
  if (new.id, new.world_id, new.name, new.founding_decree_id, new.founded_at)
     is distinct from (old.id, old.world_id, old.name, old.founding_decree_id, old.founded_at)
     or old.dissolved_at is not null then
    raise exception 'a league is immutable' using errcode = 'restrict_violation';
  end if;
  if new.dissolved_at is not null then
    if new.dissolved_at is distinct from now() or new.hegemon_city_id is distinct from old.hegemon_city_id
       or exists (select 1 from game.league_members m where m.league_id = new.id and m.left_at is null) then
      raise exception 'a league dissolves once, now, without members' using errcode = 'restrict_violation';
    end if;
    return new;
  end if;
  -- Élection (#739) : un dépouillement de la ligue, dans la transaction, donne la cité ; sa garde la veut membre.
  if exists (select 1 from game.hegemon_elections e
             where e.league_id = new.id and e.tallied_at = now() and e.hegemon_city_id = new.hegemon_city_id) then
    return new;
  end if;
  if exists (select 1 from game.league_members m
             where m.league_id = new.id and m.city_id = old.hegemon_city_id and m.left_at is null)
     or new.hegemon_city_id is distinct from (select m.city_id from game.league_members m
                                               where m.league_id = new.id and m.left_at is null
                                               order by m.joined_at, m.id limit 1) then
    raise exception 'the hegemony passes by election, or, when the hegemon leaves, to the oldest member'
      using errcode = 'restrict_violation';
  end if;
  return new;
end;
$$;
revoke execute on function game.guard_league() from public, anon, authenticated, oikos_service;

-- Dépouillement qui élit : à la validation, l'élue est l'hégémon de sa ligue. Une égalité garde l'hégémon du moment.
create or replace function game.check_hegemon_tally() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.outcome = 'elected'
     and new.hegemon_city_id is distinct from (select l.hegemon_city_id from game.leagues l where l.id = new.league_id) then
    raise exception 'a league has the hegemon its tally elects'
      using errcode = 'check_violation', constraint = 'hegemon_elections_league_hegemon';
  end if;
  return null;
end;
$$;
revoke execute on function game.check_hegemon_tally() from public, anon, authenticated, oikos_service;
drop trigger if exists hegemon_elections_league_hegemon on game.hegemon_elections;
create constraint trigger hegemon_elections_league_hegemon after update of tallied_at on game.hegemon_elections
  deferrable initially deferred for each row execute function game.check_hegemon_tally();
