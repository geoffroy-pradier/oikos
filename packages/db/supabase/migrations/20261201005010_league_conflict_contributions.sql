-- Contribution du trésor d'une ligue à un conflit (docs/specs/06-cites-politique-communaute.md, 6.3 et 6.5 ; 05-economie.md,
-- 5.5 ; 12-modele-donnees.md ; ticket 1230). Un décret `league_conflict_contribution` (migration 5000) adopté s'applique
-- une fois, à la clôture, avec sa contribution : une écriture `conflict.contribution` de deux lignes, du trésor de la
-- ligue au puits `sink_conflict_contributions`, et une ligne de `game.league_conflict_contributions` qui compte au score
-- du camp où la ligue est entrée à la déclaration, celui de sa cité hégémon ; ou il devient caduc, sans rien de cela.
-- Aucune monnaie n'est créée, et le trésor de la ligue n'est jamais débiteur (`accounts_no_overdraft`).
-- La garde des décrets qui l'applique, la résolution et le contrôle des contributions de maison qui la comptent au score
-- de son camp viennent avec la migration 5020 ; jusque-là, aucun décret ne s'applique, et cette table reste vide.
-- Rejouable (`if not exists`, `create or replace` aux signatures inchangées, déclencheurs et règles recréés). Compatible
-- avec le code précédent : il ne règle pas ce modèle, n'écrit ni ne lit cette table ; tant qu'elle est vide, les gardes
-- reprises ici (migrations 600 et 1300) rendent les mêmes verdicts qu'avant.

create table if not exists game.league_conflict_contributions (
  id uuid primary key default game.uuid_v7(),
  world_id uuid not null references game.worlds (id),
  conflict_id uuid not null,
  league_id uuid not null,
  -- Le décret qui l'engage, une fois, et sa cité, hégémon de la ligue au règlement.
  decree_id uuid not null unique references game.decrees (id),
  city_id uuid not null,
  side text not null check (side in ('declarer', 'target')),
  oboles bigint not null check (oboles between 1 and 9007199254740991),
  ledger_entry_id uuid not null unique,
  created_at timestamptz not null default now(),
  constraint league_conflict_contributions_conflict_same_world foreign key (conflict_id, world_id)
    references game.conflicts (id, world_id),
  constraint league_conflict_contributions_hegemon_camp foreign key (conflict_id, city_id)
    references game.conflict_sides (conflict_id, city_id),
  constraint league_conflict_contributions_league_same_world foreign key (league_id, world_id)
    references game.leagues (id, world_id),
  constraint league_conflict_contributions_entry_same_world foreign key (ledger_entry_id, world_id)
    references game.ledger_entries (id, world_id)
);
create index if not exists league_conflict_contributions_conflict_idx
  on game.league_conflict_contributions (conflict_id, side);

-- Une contribution de ligue naît maintenant, d'un décret adopté de ce modèle (appliqué dans la même transaction, contrôle
-- différé ci-dessous) qui la désigne, pour au plus son montant ; à un conflit en cours de son monde, relu sous un verrou
-- partagé de sa ligne comme une contribution de maison (migration 1300) ; d'une ligue en activité dont la cité du décret
-- est l'hégémon, dans le camp où la ligue est entrée à la déclaration, où cette cité est aussi ; payée par sa propre
-- écriture, de sa transaction, qui la nomme. Elle ne change plus.
create or replace function game.guard_league_conflict_contribution() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  decree game.decrees;
  conflict game.conflicts;
begin
  if new.created_at is distinct from now() then
    raise exception 'a league contribution is made now' using errcode = 'restrict_violation';
  end if;
  select * into conflict from game.conflicts c
  where c.id = new.conflict_id and c.world_id = new.world_id and c.ended_at is null for share;
  if not found then
    raise exception 'a league contributes to a conflict in progress'
      using errcode = 'check_violation', constraint = 'league_conflict_contributions_in_progress';
  end if;
  select * into decree from game.decrees d where d.id = new.decree_id;
  if decree.model is distinct from 'league_conflict_contribution' or decree.status is distinct from 'adopted'
     or (decree.world_id, decree.city_id) is distinct from (new.world_id, new.city_id)
     or lower(decree.params ->> 'leagueId') is distinct from new.league_id::text
     or lower(decree.params ->> 'conflictId') is distinct from new.conflict_id::text
     or new.oboles > (decree.params ->> 'amountOboles')::numeric then
    raise exception 'a league contributes by an adopted decree of its hegemon, within its amount'
      using errcode = 'check_violation', constraint = 'league_conflict_contributions_decree';
  end if;
  if not exists (select 1 from game.leagues l
                 where l.id = new.league_id and l.dissolved_at is null and l.hegemon_city_id = new.city_id)
     or new.side is distinct from (case new.league_id when conflict.declaring_league_id then 'declarer'
                                                      when conflict.target_league_id then 'target' end)
     or not exists (select 1 from game.conflict_sides s
                    where s.conflict_id = new.conflict_id and s.city_id = new.city_id and s.side = new.side) then
    raise exception 'a league contributes to the camp it entered, that of its hegemon city'
      using errcode = 'check_violation', constraint = 'league_conflict_contributions_camp';
  end if;
  if not exists (select 1 from game.ledger_entries e
                 where e.id = new.ledger_entry_id and e.kind = 'conflict.contribution'
                   and e.created_xact = pg_catalog.pg_current_xact_id()
                   and lower(e.meta ->> 'leagueId') = new.league_id::text
                   and e.meta ->> 'decreeId' = new.decree_id::text) then
    raise exception 'a league contribution pays by its own entry' using errcode = 'restrict_violation';
  end if;
  return new;
end;
$$;
revoke execute on function game.guard_league_conflict_contribution() from public, anon, authenticated, oikos_service;
drop trigger if exists league_conflict_contributions_guard on game.league_conflict_contributions;
create trigger league_conflict_contributions_guard before insert on game.league_conflict_contributions
  for each row execute function game.guard_league_conflict_contribution();
drop trigger if exists league_conflict_contributions_immutable on game.league_conflict_contributions;
create trigger league_conflict_contributions_immutable before update or delete on game.league_conflict_contributions
  for each row execute function game.forbid_change();
drop trigger if exists league_conflict_contributions_no_truncate on game.league_conflict_contributions;
create trigger league_conflict_contributions_no_truncate before truncate on game.league_conflict_contributions
  for each statement execute function game.forbid_change();

-- À la validation : l'écriture a exactement deux lignes, le débit du trésor de la ligue et le crédit du puits de son
-- monde, de ses oboles ; son décret est appliqué, au même instant ; le score de son camp, relu sous le verrou du score du
-- conflit (migration 1310), reste un entier sûr des clients. Le trésor de la ligue est pris par `game.league_vaults`, le
-- service ne voyant pas ce compte dans `game.accounts`.
create or replace function game.check_league_conflict_contribution_settled() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('conflict_score:' || new.conflict_id::text, 0));
  if (select coalesce(sum(c.value_oboles), 0) from game.conflict_contributions c
      where c.conflict_id = new.conflict_id and c.side = new.side)
     + (select sum(k.oboles) from game.league_conflict_contributions k
        where k.conflict_id = new.conflict_id and k.side = new.side) > 9007199254740991 then
    raise exception 'the score of a camp stays a safe integer'
      using errcode = 'check_violation', constraint = 'conflict_contributions_camp_score';
  end if;
  if (select count(*) <> 2
        or count(*) filter (where l.amount = -new.oboles and l.account_id = (
              select v.account_id from game.league_vaults() v where v.league_id = new.league_id)) <> 1
        or count(*) filter (where l.amount = new.oboles and l.account_id = (
              select a.id from game.accounts a
              where a.world_id = new.world_id and a.system_key = 'sink_conflict_contributions')) <> 1
      from game.ledger_lines l where l.entry_id = new.ledger_entry_id) then
    raise exception 'a league contribution pays its oboles from the league treasury to sink_conflict_contributions'
      using errcode = 'restrict_violation';
  end if;
  if not exists (select 1 from game.decrees d
                 where d.id = new.decree_id and d.status = 'applied' and d.applied_at = new.created_at) then
    raise exception 'a league contribution is the effect of its applied decree' using errcode = 'restrict_violation';
  end if;
  return null;
end;
$$;
revoke execute on function game.check_league_conflict_contribution_settled() from public, anon, authenticated, oikos_service;
drop trigger if exists league_conflict_contributions_settled on game.league_conflict_contributions;
create constraint trigger league_conflict_contributions_settled after insert on game.league_conflict_contributions
  deferrable initially deferred for each row execute function game.check_league_conflict_contribution_settled();

-- Trésor d'une ligue (migration 600) : il verse aussi, par une écriture `conflict.contribution` qui le nomme, une
-- contribution à un conflit ; sa forme est contrôlée à la validation, ci-dessus.
create or replace function game.check_league_treasury_line() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  treasury_league uuid;
  entry game.ledger_entries;
begin
  if tg_relid <> 'game.ledger_lines'::regclass then
    raise exception '% only runs on game.ledger_lines', tg_name using errcode = 'insufficient_privilege';
  end if;
  select a.league_id into treasury_league from game.accounts a where a.id = new.account_id;
  if treasury_league is null then
    return new;
  end if;
  select * into entry from game.ledger_entries e where e.id = new.entry_id;
  if not coalesce((entry.kind = 'city.league_contribution' and new.amount > 0)
                  or (entry.kind in ('league.dissolution', 'conflict.contribution') and new.amount < 0), false)
     or lower(entry.meta ->> 'leagueId') is distinct from treasury_league::text then
    -- Message de la migration 600, inchangé.
    raise exception 'the treasury of league % receives only contributions and pays only its dissolution', treasury_league
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

-- Une écriture `conflict.contribution` est portée par une contribution, de maison (migration 1300) ou de ligue.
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
     and not exists (select 1 from game.conflict_contributions c where c.ledger_entry_id = new.entry_id)
     and not exists (select 1 from game.league_conflict_contributions k where k.ledger_entry_id = new.entry_id) then
    raise exception 'a conflict.contribution entry is paid by its contribution' using errcode = 'restrict_violation';
  end if;
  return null;
end;
$$;

-- La clôture écrit ; aucun joueur ne lit cette table : le décret, public, dit déjà le montant engagé, et le score d'un
-- camp ne l'est qu'à la résolution (`conflict_resolutions`). Le service n'en choisit ni l'identifiant ni la date.
alter table game.league_conflict_contributions enable row level security;
revoke all on game.league_conflict_contributions from public, anon, authenticated, oikos_service;
grant select on game.league_conflict_contributions to oikos_service;
grant insert (world_id, conflict_id, league_id, decree_id, city_id, side, oboles, ledger_entry_id)
  on game.league_conflict_contributions to oikos_service;
drop policy if exists service_all on game.league_conflict_contributions;
create policy service_all on game.league_conflict_contributions for all to oikos_service using (true) with check (true);
