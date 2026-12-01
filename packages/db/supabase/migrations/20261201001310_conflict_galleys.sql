-- Galères engagées dans un conflit (docs/specs/06-cites-politique-communaute.md, 6.5 ; 04-systemes-gestion.md, 4.6 ;
-- 12-modele-donnees.md ; ticket 742). Une contribution peut engager des galères de sa maison, à quai et armées, au prix de
-- leur classe que l'API lit dans la configuration en vigueur : elles restent à quai jusqu'à la fin du conflit, car aucun
-- voyage, d'escorte ou non, ne part avec un navire engagé dans un conflit en cours. Une galère n'est engagée que dans un
-- conflit en cours à la fois ; finie, elle repart. Rien ne la détruit.
-- Rejouable (`if not exists`, `create or replace` aux signatures inchangées, déclencheurs et règles recréés) ; le code
-- précédent n'écrit ni ne lit cette table, et ses voyages restent admis : aucun navire n'est encore engagé.

create table if not exists game.conflict_galleys (
  conflict_id uuid not null,
  ship_id uuid not null,
  world_id uuid not null,
  house_id uuid not null,
  contribution_id uuid not null,
  class_id text not null check (class_id ~ '^[a-z][a-z0-9_]{1,31}$'),
  value_oboles bigint not null check (value_oboles > 0),
  primary key (conflict_id, ship_id),
  constraint conflict_galleys_conflict_same_world foreign key (conflict_id, world_id) references game.conflicts (id, world_id),
  constraint conflict_galleys_ship_of_house foreign key (ship_id, house_id, world_id)
    references game.ships (id, house_id, world_id),
  constraint conflict_galleys_contribution_same_world foreign key (contribution_id, world_id)
    references game.conflict_contributions (id, world_id)
);
create index if not exists conflict_galleys_ship_idx on game.conflict_galleys (ship_id);
create index if not exists conflict_galleys_contribution_idx on game.conflict_galleys (contribution_id);

-- Une galère s'engage avec sa contribution, de la même maison et du même conflit, faite maintenant ; sous le verrou de
-- sa ligne, que prend aussi le départ d'un voyage (migration 700) : à quai, armée, de sa classe, engagée dans aucun autre
-- conflit en cours. Relu après le verrou : un départ ou un engagement concurrent validé entre-temps est vu.
create or replace function game.guard_conflict_galley() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  ship game.ships;
begin
  if not exists (select 1 from game.conflict_contributions c
                 where c.id = new.contribution_id and c.created_at = now()
                   and c.conflict_id = new.conflict_id and c.house_id = new.house_id) then
    raise exception 'a galley is engaged by a contribution of its house, made now' using errcode = 'restrict_violation';
  end if;
  select * into ship from game.ships s where s.id = new.ship_id for update;
  if ship.class_id is distinct from new.class_id or ship.docked_city_id is null or ship.laid_up_at is not null then
    raise exception 'a galley is engaged docked and manned, of its class'
      using errcode = 'check_violation', constraint = 'conflict_galleys_docked';
  end if;
  if exists (select 1 from game.conflict_galleys g join game.conflicts c on c.id = g.conflict_id and c.ended_at is null
             where g.ship_id = new.ship_id) then
    raise exception 'a galley is engaged in one conflict in progress at most'
      using errcode = 'check_violation', constraint = 'ships_engaged';
  end if;
  return new;
end;
$$;
revoke execute on function game.guard_conflict_galley() from public, anon, authenticated, oikos_service;
drop trigger if exists conflict_galleys_guard on game.conflict_galleys;
create trigger conflict_galleys_guard before insert on game.conflict_galleys
  for each row execute function game.guard_conflict_galley();
drop trigger if exists conflict_galleys_immutable on game.conflict_galleys;
create trigger conflict_galleys_immutable before update or delete on game.conflict_galleys
  for each row execute function game.forbid_change();
drop trigger if exists conflict_galleys_no_truncate on game.conflict_galleys;
create trigger conflict_galleys_no_truncate before truncate on game.conflict_galleys
  for each statement execute function game.forbid_change();

-- Aucun voyage ne part avec un navire engagé dans un conflit en cours. Après `voyages_guard` (ordre des noms), qui
-- verrouille le navire : un engagement validé entre-temps est vu.
create or replace function game.check_ship_not_engaged() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from game.conflict_galleys g join game.conflicts c on c.id = g.conflict_id and c.ended_at is null
             where g.ship_id = new.ship_id) then
    raise exception 'a galley engaged in a conflict stays docked until it ends'
      using errcode = 'check_violation', constraint = 'ships_engaged';
  end if;
  return new;
end;
$$;
revoke execute on function game.check_ship_not_engaged() from public, anon, authenticated, oikos_service;
drop trigger if exists voyages_ship_engaged on game.voyages;
create trigger voyages_ship_engaged before insert on game.voyages
  for each row execute function game.check_ship_not_engaged();

-- Contrôle à la validation d'une contribution (migration 1300) : ses galères valent la somme de leurs valeurs, et le
-- score de son camp, relu sous le verrou du score de son conflit, reste un entier sûr des clients.
create or replace function game.check_conflict_contribution_settled() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('conflict_score:' || new.conflict_id::text, 0));
  if (select sum(c.value_oboles) from game.conflict_contributions c
      where c.conflict_id = new.conflict_id and c.side = new.side) > 9007199254740991 then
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

-- Le service engage une galère ; aucun joueur ne lit ni n'écrit cette table.
alter table game.conflict_galleys enable row level security;
revoke all on game.conflict_galleys from public, anon, authenticated, oikos_service;
grant select on game.conflict_galleys to oikos_service;
grant insert (conflict_id, ship_id, world_id, house_id, contribution_id, class_id, value_oboles)
  on game.conflict_galleys to oikos_service;
drop policy if exists service_all on game.conflict_galleys;
create policy service_all on game.conflict_galleys for all to oikos_service using (true) with check (true);
