-- Résolution des conflits et tribut (docs/specs/06-cites-politique-communaute.md, 6.5 ; 05-economie.md, 5.5 ;
-- 12-modele-donnees.md ; ticket 742). La clôture qui met fin à un conflit le résout, une fois : le score de chaque camp
-- (la somme des valeurs de ses contributions), le vainqueur au terme (le camp au plus fort score ; aucun à égalité ni
-- après une paix) et le tribut, versé par une écriture `conflict.tribute` des trésors des cités vaincues à ceux des cités
-- victorieuses, au plus `tribute_share_bps` de chaque trésor vaincu tel qu'il est avant de verser, sans création de
-- monnaie. Rejouable (`if not exists`, `create or replace` aux signatures inchangées, déclencheurs et règles recréés) ;
-- le code précédent n'écrit ni ne lit cette table, et aucun trésor de cité ne verse de tribut sans elle.

create table if not exists game.conflict_resolutions (
  conflict_id uuid primary key,
  world_id uuid not null,
  outcome text not null check (outcome in ('peace', 'expired')),
  resolved_day integer not null check (resolved_day >= 0),
  declarer_score bigint not null check (declarer_score >= 0),
  target_score bigint not null check (target_score >= 0),
  winner_side text check (winner_side in ('declarer', 'target')),
  tribute_share_bps integer not null check (tribute_share_bps between 0 and 10000),
  tribute_oboles bigint not null check (tribute_oboles >= 0),
  ledger_entry_id uuid unique,
  created_at timestamptz not null default now(),
  constraint conflict_resolutions_conflict_same_world foreign key (conflict_id, world_id)
    references game.conflicts (id, world_id),
  constraint conflict_resolutions_entry_same_world foreign key (ledger_entry_id, world_id)
    references game.ledger_entries (id, world_id),
  constraint conflict_resolutions_paid check ((tribute_oboles > 0) = (ledger_entry_id is not null)),
  constraint conflict_resolutions_winner_levies check (winner_side is not null or tribute_oboles = 0)
);

-- Une résolution naît maintenant, dans la transaction de la clôture qui met fin à son conflit (fin datée maintenant, de
-- ce jour et de cette issue), avant que cette clôture soit enregistrée : ses scores sont ceux des contributions, son
-- vainqueur celui des scores au terme ; son tribut, s'il en est un, a sa propre écriture, de sa transaction. Ni
-- modifiée ni supprimée.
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
  select coalesce(sum(value_oboles) filter (where side = 'declarer'), 0), coalesce(sum(value_oboles) filter (where side = 'target'), 0)
    into declarer, target
  from game.conflict_contributions where conflict_id = new.conflict_id;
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
revoke execute on function game.guard_conflict_resolution() from public, anon, authenticated, oikos_service;
drop trigger if exists conflict_resolutions_guard on game.conflict_resolutions;
create trigger conflict_resolutions_guard before insert on game.conflict_resolutions
  for each row execute function game.guard_conflict_resolution();
drop trigger if exists conflict_resolutions_immutable on game.conflict_resolutions;
create trigger conflict_resolutions_immutable before update or delete on game.conflict_resolutions
  for each row execute function game.forbid_change();
drop trigger if exists conflict_resolutions_no_truncate on game.conflict_resolutions;
create trigger conflict_resolutions_no_truncate before truncate on game.conflict_resolutions
  for each statement execute function game.forbid_change();

-- Avant l'insertion de chaque ligne d'une écriture `conflict.tribute`, quel que soit le rôle, sans report possible : sa
-- résolution est déjà écrite ; la ligne touche le trésor d'une cité (ni bourse, ni banque, ni ligue), une fois par
-- écriture, débité s'il est d'une cité vaincue, crédité s'il est d'une cité victorieuse ; un débit prend au plus la part
-- du tribut du trésor tel qu'il est avant cette ligne, si bien qu'aucun trésor ne devient négatif.
create or replace function game.check_conflict_tribute_line() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  resolution game.conflict_resolutions;
  treasury game.accounts;
begin
  if tg_relid <> 'game.ledger_lines'::regclass then
    raise exception '% only runs on game.ledger_lines', tg_name using errcode = 'insufficient_privilege';
  end if;
  if not exists (select 1 from game.ledger_entries e where e.id = new.entry_id and e.kind = 'conflict.tribute') then
    return new;
  end if;
  select * into resolution from game.conflict_resolutions r where r.ledger_entry_id = new.entry_id;
  select * into treasury from game.accounts a
  where a.id = new.account_id and a.kind = 'treasury' and not a.npc_purse and a.bank_id is null and a.league_id is null;
  if resolution.winner_side is null or treasury.id is null
     or not exists (select 1 from game.conflict_sides s
                    where s.conflict_id = resolution.conflict_id and s.city_id = treasury.city_id
                      and (s.side = resolution.winner_side) = (new.amount > 0))
     or exists (select 1 from game.ledger_lines l where l.entry_id = new.entry_id and l.account_id = new.account_id)
     or (new.amount < 0 and -new.amount::numeric * 10000 > treasury.balance::numeric * resolution.tribute_share_bps) then
    raise exception 'a tribute goes from the treasuries of the vanquished cities, within its share, to those of the victors'
      using errcode = 'check_violation', constraint = 'conflict_tribute_lines';
  end if;
  return new;
end;
$$;
revoke execute on function game.check_conflict_tribute_line() from public, anon, authenticated, oikos_service;
drop trigger if exists ledger_lines_conflict_tribute on game.ledger_lines;
create trigger ledger_lines_conflict_tribute before insert on game.ledger_lines
  for each row execute function game.check_conflict_tribute_line();

-- À la validation, le tribut d'une résolution est son écriture entière : la somme de ses crédits (égale à celle de ses
-- débits, l'écriture étant équilibrée).
create or replace function game.check_conflict_tribute_paid() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.ledger_entry_id is not null and new.tribute_oboles is distinct from (
       select sum(l.amount) filter (where l.amount > 0) from game.ledger_lines l where l.entry_id = new.ledger_entry_id) then
    raise exception 'a resolution levies its whole tribute entry' using errcode = 'restrict_violation';
  end if;
  return null;
end;
$$;
revoke execute on function game.check_conflict_tribute_paid() from public, anon, authenticated, oikos_service;
drop trigger if exists conflict_resolutions_tribute_paid on game.conflict_resolutions;
create constraint trigger conflict_resolutions_tribute_paid after insert on game.conflict_resolutions
  deferrable initially deferred for each row execute function game.check_conflict_tribute_paid();

-- Dépenses du trésor d'une cité (migration 601), plus le tribut, gardé ci-dessus.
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
  -- Un tribut (#742) : sa forme et ses bornes sont gardées à l'insertion de chaque ligne (`check_conflict_tribute_line`).
  if entry.kind = 'conflict.tribute' then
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

-- La clôture écrit ; tout joueur connecté lit les résolutions des conflits de son monde.
alter table game.conflict_resolutions enable row level security;
revoke all on game.conflict_resolutions from public, anon, authenticated, oikos_service;
grant select on game.conflict_resolutions to oikos_service;
grant insert (conflict_id, world_id, outcome, resolved_day, declarer_score, target_score, winner_side, tribute_share_bps,
              tribute_oboles, ledger_entry_id) on game.conflict_resolutions to oikos_service;
drop policy if exists service_all on game.conflict_resolutions;
create policy service_all on game.conflict_resolutions for all to oikos_service using (true) with check (true);
drop policy if exists conflict_resolutions_read on game.conflict_resolutions;
create policy conflict_resolutions_read on game.conflict_resolutions for select to authenticated
  using (world_id in (select game.current_world_ids()));
grant select (conflict_id, world_id, outcome, resolved_day, declarer_score, target_score, winner_side, tribute_oboles,
              created_at) on game.conflict_resolutions to authenticated;
do $$
begin
  if to_regclass('public.conflict_resolutions') is null then
    create view public.conflict_resolutions with (security_invoker = true) as
      select conflict_id, world_id, outcome, resolved_day, declarer_score, target_score, winner_side, tribute_oboles, created_at
      from game.conflict_resolutions;
  end if;
end $$;
revoke all on public.conflict_resolutions from public, anon;
grant select on public.conflict_resolutions to authenticated;
