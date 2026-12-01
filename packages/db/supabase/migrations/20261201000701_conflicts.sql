-- Conflits (docs/specs/06-cites-politique-communaute.md, 6.3 et 6.5 ; ticket 741). Une cité déclare par décret
-- (`conflict_declare`) un embargo, un blocus ou une guerre de course à une cité ou à une ligue ; la base écrit ses deux
-- camps (la cité qui déclare et sa ligue, la cible et sa ligue : la défense mutuelle). Le conflit dure de la clôture de
-- sa déclaration à celle de son dernier jour, et finit plus tôt quand chaque camp a appliqué un décret de paix
-- (`conflict_peace`). Deux cités ne sont opposées que dans un conflit en cours au plus. Les effets (migrations
-- suivantes) ne prennent ni bien ni monnaie au-delà du droit de port majoré.
-- Modèles du catalogue : migration 700 ; règlement des décrets de conflit, fin des conflits et leurs événements : 702.
-- Rejouable ; le code précédent ne propose aucun décret de conflit et n'écrit ni ne lit ces tables.

create table if not exists game.conflicts (
  id uuid primary key default game.uuid_v7(),
  world_id uuid not null references game.worlds (id),
  kind text not null check (kind in ('embargo', 'blockade', 'privateering')),
  declaration_decree_id uuid not null unique references game.decrees (id),
  -- Camp déclarant : la cité du décret et sa ligue à la déclaration.
  declaring_city_id uuid not null,
  declaring_league_id uuid,
  -- Cible : une cité (avec sa ligue à la déclaration, s'il en est une) ou une ligue seule.
  target_city_id uuid,
  target_league_id uuid,
  -- Effet fixé à la déclaration, en points de base : majoration du droit de port (embargo), allongement des trajets
  -- (guerre de course) ; nul pour un blocus, qui ferme les routes.
  effect_bps integer not null check (effect_bps between 0 and 10000),
  -- Jour de jeu que la clôture de la déclaration ouvre, et jour dont la clôture met fin au conflit.
  start_day integer not null check (start_day >= 0),
  end_day integer not null,
  declared_at timestamptz not null default now(),
  ended_at timestamptz,
  ended_day integer,
  outcome text check (outcome in ('peace', 'expired')),
  -- Décret de paix qui a conclu la paix : celui du second camp.
  peace_decree_id uuid unique references game.decrees (id),
  constraint conflicts_id_world unique (id, world_id),
  constraint conflicts_declaring_city_same_world foreign key (declaring_city_id, world_id)
    references game.cities (id, world_id),
  constraint conflicts_target_city_same_world foreign key (target_city_id, world_id)
    references game.cities (id, world_id),
  constraint conflicts_declaring_league_same_world foreign key (declaring_league_id, world_id)
    references game.leagues (id, world_id),
  constraint conflicts_target_league_same_world foreign key (target_league_id, world_id)
    references game.leagues (id, world_id),
  constraint conflicts_target check (target_city_id is not null or target_league_id is not null),
  constraint conflicts_blockade_rate check (kind <> 'blockade' or effect_bps = 0),
  constraint conflicts_calendar check (end_day > start_day),
  constraint conflicts_end check (
    (ended_at is null) = (outcome is null) and (ended_at is null) = (ended_day is null)
    and (peace_decree_id is not null) = (outcome is not distinct from 'peace')
    and (ended_day is null or ended_day >= start_day))
);
create index if not exists conflicts_world_active_idx on game.conflicts (world_id) where ended_at is null;

-- Camps d'un conflit, écrits par la base à la déclaration (déclencheur), immuables : une cité dans un camp au plus.
create table if not exists game.conflict_sides (
  conflict_id uuid not null,
  world_id uuid not null,
  city_id uuid not null,
  side text not null check (side in ('declarer', 'target')),
  primary key (conflict_id, city_id),
  constraint conflict_sides_conflict_same_world foreign key (conflict_id, world_id)
    references game.conflicts (id, world_id),
  constraint conflict_sides_city_same_world foreign key (city_id, world_id) references game.cities (id, world_id)
);
create index if not exists conflict_sides_city_idx on game.conflict_sides (city_id);

-- Ligue cible d'une déclaration : celle de la cité visée, s'il en est une, ou la ligue visée.
create or replace function game.conflict_target_league(p_target_city uuid, p_target_league uuid)
returns uuid
language sql stable
set search_path = ''
as $$
  select case when p_target_city is null then p_target_league
              else (select m.league_id from game.league_members m where m.city_id = p_target_city and m.left_at is null) end;
$$;

-- Camps qu'une déclaration formerait maintenant : la cité qui déclare et les membres en activité de sa ligue ; la cité
-- visée et les membres de sa ligue, ou ceux de la ligue visée. Une cité des deux camps y figure deux fois.
create or replace function game.conflict_camps(p_city uuid, p_target_city uuid, p_target_league uuid)
returns table (city_id uuid, side text)
language sql stable
set search_path = ''
as $$
  select p_city, 'declarer'
  union
  select m.city_id, 'declarer' from game.league_members m
  where m.left_at is null
    and m.league_id = (select d.league_id from game.league_members d where d.city_id = p_city and d.left_at is null)
  union
  select p_target_city, 'target' where p_target_city is not null
  union
  select m.city_id, 'target' from game.league_members m
  where m.left_at is null and m.league_id = game.conflict_target_league(p_target_city, p_target_league);
$$;

-- Ce qui empêche maintenant une déclaration, nul sinon : une cible qui n'est pas une cité du monde ou une ligue en activité
-- du monde (`target_inactive`), une cité dans les deux camps (`same_camp` : la cité elle-même, sa ligue), ou deux cités
-- des deux camps déjà opposées dans un conflit en cours (`in_conflict`). La clôture et l'API en tirent la caducité ou le
-- refus, la garde la même règle.
create or replace function game.conflict_obstacle(p_world_id uuid, p_city uuid, p_target_city uuid, p_target_league uuid)
returns text
language sql stable
set search_path = ''
as $$
  select case
    when (p_target_city is null) = (p_target_league is null)
      or (p_target_city is not null
          and not exists (select 1 from game.cities c where c.id = p_target_city and c.world_id = p_world_id))
      or (p_target_league is not null
          and not exists (select 1 from game.leagues l
                          where l.id = p_target_league and l.world_id = p_world_id and l.dissolved_at is null))
      then 'target_inactive'
    when exists (select 1 from game.conflict_camps(p_city, p_target_city, p_target_league) a
                 join game.conflict_camps(p_city, p_target_city, p_target_league) b
                   on b.city_id = a.city_id and b.side <> a.side)
      then 'same_camp'
    when exists (select 1 from game.conflict_camps(p_city, p_target_city, p_target_league) a
                 join game.conflict_camps(p_city, p_target_city, p_target_league) b
                   on a.side = 'declarer' and b.side = 'target'
                 join game.conflict_sides sa on sa.city_id = a.city_id
                 join game.conflict_sides sb on sb.conflict_id = sa.conflict_id and sb.city_id = b.city_id
                   and sb.side <> sa.side
                 join game.conflicts c on c.id = sa.conflict_id and c.ended_at is null)
      then 'in_conflict'
  end;
$$;

-- Conflit : déclaré maintenant, par la clôture en cours (jour pas encore enregistré), par le décret adopté de sa cité, du
-- genre et vers la cible votés, avec les ligues du moment, sans obstacle. Le verrou du monde fait se suivre deux
-- déclarations ; sous READ COMMITTED, l'obstacle lu après lui voit la déclaration validée de l'autre. La fin d'un
-- conflit est gardée par la migration 702 ; d'ici là, le service ne modifie aucun conflit.
create or replace function game.guard_conflict() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  decree game.decrees;
  obstacle text;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('close:' || new.world_id::text, 0));
  if new.declared_at is distinct from now() or new.ended_at is not null then
    raise exception 'a conflict is declared now' using errcode = 'restrict_violation';
  end if;
  if exists (select 1 from game.daily_closes c where c.world_id = new.world_id and c.game_day >= new.start_day) then
    raise exception 'a conflict is declared by the close of its first day' using errcode = 'restrict_violation';
  end if;
  select * into decree from game.decrees d where d.id = new.declaration_decree_id;
  if decree.model is distinct from 'conflict_declare' or decree.status is distinct from 'adopted'
     or decree.world_id is distinct from new.world_id or decree.city_id is distinct from new.declaring_city_id
     or decree.params ->> 'kind' is distinct from new.kind
     or lower(decree.params ->> 'targetCityId') is distinct from new.target_city_id::text
     or (decree.params ? 'targetLeagueId'
         and lower(decree.params ->> 'targetLeagueId') is distinct from new.target_league_id::text)
     or new.declaring_league_id is distinct from (select m.league_id from game.league_members m
                                                  where m.city_id = new.declaring_city_id and m.left_at is null)
     or new.target_league_id is distinct from game.conflict_target_league(new.target_city_id, new.target_league_id) then
    raise exception 'a conflict is declared by an adopted decree of its city, with the leagues of the day'
      using errcode = 'check_violation', constraint = 'conflicts_declaration_decree';
  end if;
  obstacle := game.conflict_obstacle(new.world_id, new.declaring_city_id, new.target_city_id,
                                     case when new.target_city_id is null then new.target_league_id end);
  if obstacle is not null then
    raise exception 'two cities are opposed in one conflict at most (%)', obstacle
      using errcode = 'check_violation', constraint = 'conflicts_one_per_pair';
  end if;
  return new;
end;
$$;

-- Camps écrits par la base, juste après la déclaration : le service n'écrit aucun camp.
create or replace function game.write_conflict_sides() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into game.conflict_sides (conflict_id, world_id, city_id, side)
  select new.id, new.world_id, c.city_id, c.side
  from game.conflict_camps(new.declaring_city_id, new.target_city_id,
                           case when new.target_city_id is null then new.target_league_id end) c;
  return null;
end;
$$;

revoke execute on function game.guard_conflict(), game.write_conflict_sides()
  from public, anon, authenticated, oikos_service;
revoke execute on function game.conflict_target_league(uuid, uuid), game.conflict_camps(uuid, uuid, uuid)
  from public, anon, authenticated;
revoke execute on function game.conflict_obstacle(uuid, uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function game.conflict_target_league(uuid, uuid), game.conflict_camps(uuid, uuid, uuid),
  game.conflict_obstacle(uuid, uuid, uuid, uuid) to oikos_service;
drop trigger if exists conflicts_guard on game.conflicts;
create trigger conflicts_guard before insert on game.conflicts
  for each row execute function game.guard_conflict();
drop trigger if exists conflicts_sides on game.conflicts;
create trigger conflicts_sides after insert on game.conflicts
  for each row execute function game.write_conflict_sides();

-- Droits du service : ni identifiant, ni date que la garde fixe, aucun camp, aucune modification, aucune suppression.
alter table game.conflicts enable row level security;
alter table game.conflict_sides enable row level security;
revoke all on game.conflicts, game.conflict_sides from public, anon, authenticated, oikos_service;
grant select on game.conflicts, game.conflict_sides to oikos_service;
grant insert (world_id, kind, declaration_decree_id, declaring_city_id, declaring_league_id, target_city_id,
              target_league_id, effect_bps, start_day, end_day) on game.conflicts to oikos_service;
drop policy if exists service_all on game.conflicts;
create policy service_all on game.conflicts for all to oikos_service using (true) with check (true);
drop policy if exists service_all on game.conflict_sides;
create policy service_all on game.conflict_sides for all to oikos_service using (true) with check (true);
