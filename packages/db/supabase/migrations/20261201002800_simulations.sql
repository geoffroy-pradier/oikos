-- Simulations d'Olympe (docs/specs/15-back-office-olympe.md 15.1 et 15.2, ticket 761). Une demande du module
-- Simulateur : la configuration candidate, déjà validée par l'API, ses jours et sa graine, puis son état, son rapport ou
-- son erreur. Le moteur la joue sur une base de simulation distincte de celle du jeu ; cette table ne garde que la
-- demande et son issue. Écrite par le seul service : aucun client ne la lit ni ne l'écrit. Une seule simulation à la
-- fois : au plus une ligne en attente ou en cours. La base date chaque étape et n'admet que les passages
-- en attente → en cours → finie ou en échec. Rejouable (`if not exists`, `create or replace` à signature inchangée,
-- déclencheur et règle recréés) ; le code précédent ne lit ni n'écrit cette table.

create table if not exists admin.simulations (
  id uuid primary key default game.uuid_v7(),
  -- Compte qui l'a demandée : une trace, comme le journal des commandes, sans clé vers les comptes.
  requested_by uuid not null,
  -- Version enregistrée d'où vient la candidate ; nulle pour une configuration envoyée telle quelle.
  version_id uuid references config.versions (id),
  candidate jsonb not null,
  days integer not null,
  seed text not null,
  state text not null default 'queued',
  report jsonb,
  error text,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz,
  constraint simulations_state check (state in ('queued', 'running', 'done', 'failed')),
  constraint simulations_days check (days between 2 and 30),
  constraint simulations_seed check (char_length(seed) between 16 and 128),
  constraint simulations_error_length check (char_length(error) <= 4000),
  constraint simulations_outcome check (
    case state
      when 'queued' then started_at is null and finished_at is null and report is null and error is null
      when 'running' then started_at is not null and finished_at is null and report is null and error is null
      when 'done' then finished_at is not null and report is not null and error is null
      else finished_at is not null and report is null and error is not null
    end)
);
-- Une seule simulation à la fois : celle qui attend ou qui tourne.
create unique index if not exists simulations_one_active on admin.simulations ((true))
  where state in ('queued', 'running');
create index if not exists simulations_created_idx on admin.simulations (created_at desc, id desc);

-- Une demande naît en attente, maintenant. Ensuite, seuls l'état, le rapport et l'erreur changent, dans l'ordre :
-- en attente → en cours (datée du départ), en cours → finie ou en échec (datée de la fin).
create or replace function admin.guard_simulation() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.state <> 'queued' or new.created_at is distinct from now() then
      raise exception 'a simulation is requested now, queued' using errcode = 'restrict_violation';
    end if;
    return new;
  end if;
  if (new.requested_by, new.version_id, new.candidate, new.days, new.seed, new.created_at)
     is distinct from (old.requested_by, old.version_id, old.candidate, old.days, old.seed, old.created_at) then
    raise exception 'a simulation keeps its request' using errcode = 'restrict_violation';
  end if;
  if (old.state, new.state) = ('queued', 'running') then
    new.started_at := clock_timestamp();
  elsif old.state = 'running' and new.state in ('done', 'failed') then
    new.finished_at := clock_timestamp();
  else
    raise exception 'simulation % cannot go from % to %', old.id, old.state, new.state
      using errcode = 'check_violation', constraint = 'simulations_transition';
  end if;
  return new;
end $$;
revoke execute on function admin.guard_simulation() from public, anon, authenticated, oikos_service;
drop trigger if exists simulations_guard on admin.simulations;
create trigger simulations_guard before insert or update on admin.simulations
  for each row execute function admin.guard_simulation();

-- Droits : le service demande, lit et fait avancer ; il ne supprime rien. Aucun client n'y a accès.
alter table admin.simulations enable row level security;
revoke all on admin.simulations from public, anon, authenticated, oikos_service;
grant select on admin.simulations to oikos_service;
grant insert (requested_by, version_id, candidate, days, seed) on admin.simulations to oikos_service;
grant update (state, report, error) on admin.simulations to oikos_service;
drop policy if exists service_all on admin.simulations;
create policy service_all on admin.simulations for all to oikos_service using (true) with check (true);
