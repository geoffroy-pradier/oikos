-- Jeux de l'Olympiade (docs/specs/06-cites-politique-communaute.md, 6.6 ; 05-economie.md, 5.5 ; 12-modele-donnees.md ;
-- ticket 748). À la fin d'une Olympiade, la clôture classe chaque épreuve ouverte : le palmarès (`games_results`), les
-- titres permanents (`titles`) et les récompenses, payées par le robinet `faucet_games_rewards` en une écriture
-- `games.reward` par rang récompensé. Rejouable (`on conflict do nothing`, `if not exists`, `create or replace` aux
-- signatures inchangées, déclencheurs et règles recréés) ; le code précédent ne lit ni n'écrit ces tables ni ce compte.

insert into game.system_account_kinds (key, allow_negative) values ('faucet_games_rewards', true)
on conflict do nothing;

-- Un rang d'une épreuve d'une Olympiade (jours de jeu `first_day` à `last_day`, bornes comprises), conclue par la
-- clôture du jour `concluded_day` : une maison, ou une cité pour la plus grande dépense de fêtes, son score (oboles ou
-- heures, jamais nul) et sa récompense, payée par son écriture quand elle n'est pas nulle.
create table if not exists game.games_results (
  id uuid primary key default game.uuid_v7(),
  world_id uuid not null references game.worlds (id),
  olympiad integer not null,
  first_day integer not null,
  last_day integer not null,
  concluded_day integer not null,
  event text not null
    check (event in ('operating_result', 'sea_hours', 'liturgy_spending', 'festival_spending')),
  rank integer not null check (rank between 1 and 10),
  house_id uuid,
  city_id uuid,
  score bigint not null check (score > 0),
  reward bigint not null check (reward >= 0),
  ledger_entry_id uuid unique references game.ledger_entries (id),
  created_at timestamptz not null default now(),
  constraint games_results_id_world_unique unique (id, world_id),
  constraint games_results_rank_once unique (world_id, olympiad, event, rank),
  constraint games_results_days check (first_day <= last_day and last_day < concluded_day),
  -- L'Olympiade et ses jours se répondent : des Olympiades de `last_day - first_day + 1` jours depuis le jour 4 (lundi
  -- 5 janvier 1970), comme `olympiadGameDays`.
  constraint games_results_olympiad_days check (first_day = 4 + olympiad * (last_day - first_day + 1)),
  constraint games_results_holder check (
    (event = 'festival_spending') = (city_id is not null) and (house_id is null) = (city_id is not null)),
  constraint games_results_paid check ((reward > 0) = (ledger_entry_id is not null)),
  constraint games_results_house_same_world foreign key (house_id, world_id) references game.houses (id, world_id),
  constraint games_results_city_same_world foreign key (city_id, world_id) references game.cities (id, world_id),
  constraint games_results_played_close foreign key (world_id, concluded_day)
    references game.daily_closes (world_id, game_day) deferrable initially deferred
);
create unique index if not exists games_results_house_once on game.games_results (world_id, olympiad, event, house_id)
  where house_id is not null;
create unique index if not exists games_results_city_once on game.games_results (world_id, olympiad, event, city_id)
  where city_id is not null;
create index if not exists games_results_house_idx on game.games_results (house_id) where house_id is not null;

-- Un titre, gagné par un rang du palmarès : il ne s'achète pas, ne se perd pas et ne change pas.
create table if not exists game.titles (
  id uuid primary key default game.uuid_v7(),
  world_id uuid not null,
  result_id uuid not null unique,
  title text not null check (title ~ '^[a-z][a-z0-9_]{0,31}$'),
  created_at timestamptz not null default now(),
  constraint titles_result_same_world foreign key (result_id, world_id) references game.games_results (id, world_id)
);

-- Un rang naît maintenant, dans la transaction de la clôture qui le conclut, avant qu'elle soit enregistrée (même verrou
-- que la clôture), pour une maison de joueur dont le compte n'est pas exclu (exclusion validée en vigueur à l'heure de
-- l'instruction, comme pour une liturgie) ; payé, par sa propre écriture `games.reward`, créée par la même transaction.
-- Un titre naît avec son rang. Ni l'un ni l'autre ne change ensuite.
create or replace function game.guard_games_result() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  result game.games_results;
begin
  if tg_table_name = 'titles' then
    select * into result from game.games_results r where r.id = new.result_id;
    if new.created_at is distinct from now() or result.created_at is distinct from now() then
      raise exception 'a title is won with its rank' using errcode = 'restrict_violation';
    end if;
    return new;
  end if;
  if new.created_at is distinct from now() then
    raise exception 'a games rank is concluded now' using errcode = 'restrict_violation';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('close:' || new.world_id::text, 0));
  if exists (select 1 from game.daily_closes c where c.world_id = new.world_id and c.game_day >= new.concluded_day) then
    raise exception 'a games rank is concluded before its close is recorded' using errcode = 'restrict_violation';
  end if;
  if new.house_id is not null and not exists (
    select 1 from game.houses h
    where h.id = new.house_id and h.kind = 'player'
      and not exists (select 1 from admin.sanctions x
                      where x.user_id = h.user_id and x.kind = 'ban' and x.validated_by is not null
                        and x.starts_at <= statement_timestamp()
                        and (x.ends_at is null or x.ends_at > statement_timestamp()))) then
    raise exception 'a games rank goes to a player house that is not banned'
      using errcode = 'check_violation', constraint = 'games_results_house_eligible';
  end if;
  if new.ledger_entry_id is not null and not exists (
    select 1 from game.ledger_entries e
    where e.id = new.ledger_entry_id and e.kind = 'games.reward' and e.world_id = new.world_id
      and e.created_xact = pg_catalog.pg_current_xact_id()) then
    raise exception 'a games reward is paid by its own entry' using errcode = 'restrict_violation';
  end if;
  return new;
end;
$$;
revoke execute on function game.guard_games_result() from public, anon, authenticated, oikos_service;
drop trigger if exists games_results_guard on game.games_results;
create trigger games_results_guard before insert on game.games_results
  for each row execute function game.guard_games_result();
drop trigger if exists titles_guard on game.titles;
create trigger titles_guard before insert on game.titles
  for each row execute function game.guard_games_result();
drop trigger if exists games_results_immutable on game.games_results;
create trigger games_results_immutable before update or delete on game.games_results
  for each row execute function game.forbid_change();
drop trigger if exists games_results_no_truncate on game.games_results;
create trigger games_results_no_truncate before truncate on game.games_results
  for each statement execute function game.forbid_change();
drop trigger if exists titles_immutable on game.titles;
create trigger titles_immutable before update or delete on game.titles
  for each row execute function game.forbid_change();
drop trigger if exists titles_no_truncate on game.titles;
create trigger titles_no_truncate before truncate on game.titles
  for each statement execute function game.forbid_change();

-- Forme exacte d'une écriture `games.reward`, relue à la validation à chaque ligne : un rang du palmarès la porte, et
-- elle a deux lignes exactement, le robinet de son monde débité de la récompense et la trésorerie de la maison classée,
-- ou le trésor de la cité classée, crédités d'autant.
create or replace function game.check_games_reward_entry() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  result game.games_results;
begin
  if tg_relid <> 'game.ledger_lines'::regclass then
    raise exception '% only runs on game.ledger_lines', tg_name using errcode = 'insufficient_privilege';
  end if;
  if not exists (select 1 from game.ledger_entries e where e.id = new.entry_id and e.kind = 'games.reward') then
    return null;
  end if;
  select * into result from game.games_results r where r.ledger_entry_id = new.entry_id;
  if result.id is null or (select count(*) <> 2
         or count(*) filter (where l.amount = result.reward
                               and ((a.kind = 'house' and a.house_id = result.house_id)
                                    or (a.kind = 'treasury' and a.city_id = result.city_id and not a.npc_purse
                                        and a.bank_id is null and a.league_id is null))) <> 1
         or count(*) filter (where a.world_id = result.world_id and a.system_key = 'faucet_games_rewards'
                               and l.amount = -result.reward) <> 1
       from game.ledger_lines l join game.accounts a on a.id = l.account_id where l.entry_id = new.entry_id) then
    raise exception 'a games reward is paid by its own entry, from the games faucet to the ranked house or city'
      using errcode = 'restrict_violation';
  end if;
  return null;
end;
$$;
revoke execute on function game.check_games_reward_entry() from public, anon, authenticated, oikos_service;
drop trigger if exists ledger_lines_games_reward on game.ledger_lines;
create constraint trigger ledger_lines_games_reward after insert on game.ledger_lines
  deferrable initially deferred for each row execute function game.check_games_reward_entry();

-- Une Olympiade d'un monde n'est conclue qu'une fois : un seul événement `GamesConcluded` par monde et par Olympiade.
create unique index if not exists domain_events_games_concluded_once on game.domain_events
  ((payload ->> 'worldId'), (payload ->> 'olympiad')) where type = 'GamesConcluded';

-- La clôture écrit ; les joueurs lisent par les vues publiques du palmarès et des titres (migration suivante).
alter table game.games_results enable row level security;
alter table game.titles enable row level security;
revoke all on game.games_results, game.titles from public, anon, authenticated, oikos_service;
grant select on game.games_results, game.titles to oikos_service;
grant insert (world_id, olympiad, first_day, last_day, concluded_day, event, rank, house_id, city_id, score, reward,
              ledger_entry_id) on game.games_results to oikos_service;
grant insert (world_id, result_id, title) on game.titles to oikos_service;
drop policy if exists service_all on game.games_results;
create policy service_all on game.games_results for all to oikos_service using (true) with check (true);
drop policy if exists service_all on game.titles;
create policy service_all on game.titles for all to oikos_service using (true) with check (true);
