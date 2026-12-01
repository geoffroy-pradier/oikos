-- Contributions aux conflits (docs/specs/06-cites-politique-communaute.md, 6.5 ; 05-economie.md, 5.5 ; 12-modele-donnees.md ;
-- ticket 742). Une maison citoyenne d'une cité d'un camp d'un conflit en cours y contribue : ses oboles (mercenaires) vont
-- au puits `sink_conflict_contributions` par une écriture `conflict.contribution`, ses vivres sortent de son stock dans sa
-- cité vers l'extrémité `conflict_supplies` du journal des stocks, d'où rien ne revient. La valeur de chaque part, fixée
-- par l'API à la configuration en vigueur, fait le score de son camp. Les galères viennent avec la migration 1310.
-- Rejouable (`on conflict do nothing`, `if not exists`, contraintes posées si absentes, `create or replace`, déclencheurs
-- et règles recréés) ; le code précédent n'écrit ni ne lit ce compte, cette table, cette colonne ni cette extrémité.

insert into game.system_account_kinds (key, allow_negative) values ('sink_conflict_contributions', false)
on conflict do nothing;

create table if not exists game.conflict_contributions (
  id uuid primary key default game.uuid_v7(),
  world_id uuid not null references game.worlds (id),
  conflict_id uuid not null,
  house_id uuid not null,
  -- Cité de la maison, dont elle est citoyenne, et son camp dans le conflit.
  city_id uuid not null,
  side text not null check (side in ('declarer', 'target')),
  oboles bigint not null check (oboles >= 0),
  -- Valeur des vivres et des galères, en oboles, à la configuration en vigueur à la contribution.
  supplies_oboles bigint not null default 0 check (supplies_oboles >= 0),
  galleys_oboles bigint not null default 0 check (galleys_oboles >= 0),
  value_oboles bigint generated always as (oboles + supplies_oboles + galleys_oboles) stored,
  ledger_entry_id uuid unique,
  created_at timestamptz not null default now(),
  constraint conflict_contributions_id_world unique (id, world_id),
  constraint conflict_contributions_conflict_same_world foreign key (conflict_id, world_id)
    references game.conflicts (id, world_id),
  constraint conflict_contributions_camp foreign key (conflict_id, city_id) references game.conflict_sides (conflict_id, city_id),
  constraint conflict_contributions_house_same_world foreign key (house_id, world_id) references game.houses (id, world_id),
  constraint conflict_contributions_city_same_world foreign key (city_id, world_id) references game.cities (id, world_id),
  constraint conflict_contributions_entry_same_world foreign key (ledger_entry_id, world_id)
    references game.ledger_entries (id, world_id),
  constraint conflict_contributions_worth check (oboles + supplies_oboles + galleys_oboles between 1 and 9007199254740991),
  constraint conflict_contributions_money_entry check ((oboles > 0) = (ledger_entry_id is not null))
);
create index if not exists conflict_contributions_conflict_idx on game.conflict_contributions (conflict_id, side);
create index if not exists conflict_contributions_house_idx on game.conflict_contributions (house_id);

-- Journal des stocks : un mouvement vers `conflict_supplies` est rattaché à sa contribution, une fois par bien, et rien
-- n'en revient. `not valid` : aucune ligne antérieure n'a de contribution ni ne touche cette extrémité.
alter table game.stock_ledger add column if not exists conflict_contribution_id uuid;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'stock_ledger_conflict_contribution_same_world'
                   and conrelid = 'game.stock_ledger'::regclass) then
    alter table game.stock_ledger add constraint stock_ledger_conflict_contribution_same_world
      foreign key (conflict_contribution_id, world_id) references game.conflict_contributions (id, world_id);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'stock_ledger_conflict_supplies_one_way'
                   and conrelid = 'game.stock_ledger'::regclass) then
    alter table game.stock_ledger add constraint stock_ledger_conflict_supplies_one_way
      check (from_system is distinct from 'conflict_supplies'
             and coalesce(to_system = 'conflict_supplies', false) = (conflict_contribution_id is not null)) not valid;
  end if;
end $$;
create unique index if not exists stock_ledger_conflict_contribution_good_idx
  on game.stock_ledger (conflict_contribution_id, good_id) where conflict_contribution_id is not null;

-- Une contribution naît maintenant, d'une maison citoyenne de sa cité, dans le camp de cette cité, à un conflit en cours
-- de son monde, relu sous un verrou partagé de sa ligne : la clôture qui y met fin attend la validation de la
-- contribution, ou la contribution voit le conflit fini. Son écriture, s'il en est une, est de sa transaction et de sa
-- nature. Elle ne change plus.
create or replace function game.guard_conflict_contribution() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.created_at is distinct from now() then
    raise exception 'a conflict contribution is made now' using errcode = 'restrict_violation';
  end if;
  perform 1 from game.conflicts c
  where c.id = new.conflict_id and c.world_id = new.world_id and c.ended_at is null for share;
  if not found then
    raise exception 'a contribution goes to a conflict in progress'
      using errcode = 'check_violation', constraint = 'conflict_contributions_in_progress';
  end if;
  if not exists (select 1 from game.citizenships z
                 where z.house_id = new.house_id and z.city_id = new.city_id and z.status = 'citizen')
     or not exists (select 1 from game.conflict_sides s
                    where s.conflict_id = new.conflict_id and s.city_id = new.city_id and s.side = new.side) then
    raise exception 'a citizen house contributes to the camp of its city'
      using errcode = 'check_violation', constraint = 'conflict_contributions_citizen_camp';
  end if;
  if new.ledger_entry_id is not null and not exists (
       select 1 from game.ledger_entries e
       where e.id = new.ledger_entry_id and e.kind = 'conflict.contribution'
         and e.created_xact = pg_catalog.pg_current_xact_id()) then
    raise exception 'a contribution pays by its own entry' using errcode = 'restrict_violation';
  end if;
  return new;
end;
$$;
revoke execute on function game.guard_conflict_contribution() from public, anon, authenticated, oikos_service;
drop trigger if exists conflict_contributions_guard on game.conflict_contributions;
create trigger conflict_contributions_guard before insert on game.conflict_contributions
  for each row execute function game.guard_conflict_contribution();
drop trigger if exists conflict_contributions_immutable on game.conflict_contributions;
create trigger conflict_contributions_immutable before update or delete on game.conflict_contributions
  for each row execute function game.forbid_change();
drop trigger if exists conflict_contributions_no_truncate on game.conflict_contributions;
create trigger conflict_contributions_no_truncate before truncate on game.conflict_contributions
  for each statement execute function game.forbid_change();

-- À la validation, une contribution est réglée : ses oboles passent de la trésorerie de sa maison au puits de son monde,
-- en deux lignes exactement ; ses vivres valent quelque chose si et seulement si elle en a versé ; ses galères, tant que
-- la migration 1310 ne les admet pas, ne valent rien. Au nom du propriétaire, quel que soit le rôle.
create or replace function game.check_conflict_contribution_settled() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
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
  if new.galleys_oboles <> 0 then
    raise exception 'a contribution is worth its galleys, and only them' using errcode = 'restrict_violation';
  end if;
  return null;
end;
$$;
revoke execute on function game.check_conflict_contribution_settled() from public, anon, authenticated, oikos_service;
drop trigger if exists conflict_contributions_settled on game.conflict_contributions;
create constraint trigger conflict_contributions_settled after insert on game.conflict_contributions
  deferrable initially deferred for each row execute function game.check_conflict_contribution_settled();

-- Une écriture `conflict.contribution` est portée par une contribution, qui en vérifie la forme (ci-dessus).
create or replace function game.check_conflict_contribution_entry() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_relid <> 'game.ledger_lines'::regclass then
    raise exception '% only runs on game.ledger_lines', tg_name using errcode = 'insufficient_privilege';
  end if;
  if exists (select 1 from game.ledger_entries e where e.id = new.entry_id and e.kind = 'conflict.contribution')
     and not exists (select 1 from game.conflict_contributions c where c.ledger_entry_id = new.entry_id) then
    raise exception 'a conflict.contribution entry is paid by its contribution' using errcode = 'restrict_violation';
  end if;
  return null;
end;
$$;
revoke execute on function game.check_conflict_contribution_entry() from public, anon, authenticated, oikos_service;
drop trigger if exists ledger_lines_conflict_contribution on game.ledger_lines;
create constraint trigger ledger_lines_conflict_contribution after insert on game.ledger_lines
  deferrable initially deferred for each row execute function game.check_conflict_contribution_entry();

-- Des vivres sortent, dans la transaction de leur contribution, du stock de sa maison dans sa cité.
create or replace function game.check_conflict_supply_movement() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_relid <> 'game.stock_ledger'::regclass then
    raise exception '% only runs on game.stock_ledger', tg_name using errcode = 'insufficient_privilege';
  end if;
  if new.kind <> 'conflict.contribution' or new.from_inventory_id is null or not exists (
       select 1 from game.conflict_contributions c join game.inventories i on i.id = new.from_inventory_id
       where c.id = new.conflict_contribution_id and c.created_at = now()
         and i.house_id = c.house_id and i.city_id = c.city_id) then
    raise exception 'supplies leave the stock of the contributing house in its city, when it contributes'
      using errcode = 'restrict_violation';
  end if;
  return new;
end;
$$;
revoke execute on function game.check_conflict_supply_movement() from public, anon, authenticated, oikos_service;
drop trigger if exists stock_ledger_conflict_supplies on game.stock_ledger;
create trigger stock_ledger_conflict_supplies before insert on game.stock_ledger
  for each row when (new.conflict_contribution_id is not null) execute function game.check_conflict_supply_movement();

-- Le service lit et écrit une contribution sans en choisir ni l'identifiant, ni la date, ni la valeur totale ; une
-- maison lit les siennes (`my_conflict_contributions`), aucun autre joueur.
alter table game.conflict_contributions enable row level security;
revoke all on game.conflict_contributions from public, anon, authenticated, oikos_service;
grant select on game.conflict_contributions to oikos_service;
grant insert (world_id, conflict_id, house_id, city_id, side, oboles, supplies_oboles, galleys_oboles, ledger_entry_id)
  on game.conflict_contributions to oikos_service;
drop policy if exists service_all on game.conflict_contributions;
create policy service_all on game.conflict_contributions for all to oikos_service using (true) with check (true);
drop policy if exists conflict_contributions_read_own on game.conflict_contributions;
create policy conflict_contributions_read_own on game.conflict_contributions for select to authenticated
  using (house_id in (select game.current_house_ids()));
grant select (id, conflict_id, house_id, city_id, side, oboles, supplies_oboles, galleys_oboles, value_oboles, created_at)
  on game.conflict_contributions to authenticated;
do $$
begin
  if to_regclass('public.my_conflict_contributions') is null then
    create view public.my_conflict_contributions with (security_invoker = true) as
      select id, conflict_id, house_id, city_id, side, oboles, supplies_oboles, galleys_oboles, value_oboles, created_at
      from game.conflict_contributions;
  end if;
end $$;
revoke all on public.my_conflict_contributions from public, anon;
grant select on public.my_conflict_contributions to authenticated;
