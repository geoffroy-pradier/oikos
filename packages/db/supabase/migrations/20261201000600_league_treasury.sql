-- Trésor commun des ligues (docs/specs/06-cites-politique-communaute.md, 6.5 ; 05-economie.md, 5.6 ; ticket 738).
-- Un compte du grand livre par ligue, que la base ouvre à la fondation, jamais débiteur. Décision : comme le coffre d'une
-- banque (migration 9940), c'est un compte de cité (`kind = 'treasury'`), marqué de sa ligue et tenu dans la cité
-- fondatrice ; une nature de compte nouvelle casserait le rejeu de la migration 20 (ADR 0004). Il ne reçoit que les
-- contributions des cités membres (`city.league_contribution`, migration 601) et ne verse que sa dissolution
-- (`league.dissolution`, migration 602) ; il paiera les contributions aux conflits de la ligue (« P40 »).
-- Rejouable (`if not exists`, `create or replace`, ajouts conditionnels, déclencheurs et règles recréés) ; compatible
-- avec le code précédent, à qui la règle par ligne du service cache ces comptes comme les coffres : il trouve toujours
-- un seul trésor par cité, et les comptes publics des cités (`city_treasury`) ne les comptent pas.

alter table game.accounts add column if not exists league_id uuid;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'accounts_league_treasury' and conrelid = 'game.accounts'::regclass) then
    alter table game.accounts add constraint accounts_league_treasury
      foreign key (league_id, world_id) references game.leagues (id, world_id);
    alter table game.accounts add constraint accounts_league_treasury_of_city
      check (league_id is null or (kind = 'treasury' and not npc_purse and bank_id is null));
    alter table game.accounts add constraint accounts_one_per_league unique (league_id);
  end if;
  -- Le trésor et la bourse d'une cité restent uniques ; les trésors des ligues qu'elle a fondées n'en sont pas.
  -- Même nom que l'index de la migration 9940, qui ne le recrée donc pas.
  if not exists (select 1 from pg_indexes where schemaname = 'game' and indexname = 'accounts_city_treasury_once'
                   and indexdef like '%league_id IS NULL%') then
    drop index if exists game.accounts_city_treasury_once;
    create unique index accounts_city_treasury_once on game.accounts (city_id, npc_purse)
      where city_id is not null and bank_id is null and league_id is null;
  end if;
end $$;
create index if not exists accounts_league_idx on game.accounts (league_id) where league_id is not null;

-- La ligue d'un trésor fait partie de l'identité du compte, immuable comme le reste (migration 9940).
create or replace function game.guard_account() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.balance <> 0 then
      raise exception 'an account starts with a zero balance' using errcode = 'restrict_violation';
    end if;
    return new;
  end if;
  if (new.id, new.world_id, new.kind, new.house_id, new.system_key, new.city_id, new.npc_purse, new.bank_id,
      new.league_id, new.allow_negative, new.created_at)
     is distinct from (old.id, old.world_id, old.kind, old.house_id, old.system_key, old.city_id, old.npc_purse,
      old.bank_id, old.league_id, old.allow_negative, old.created_at) then
    raise exception 'account identity is immutable' using errcode = 'restrict_violation';
  end if;
  if new.balance is distinct from old.balance and not game.written_by_owner_trigger(tg_relid) then
    raise exception 'account balance changes only through ledger lines' using errcode = 'restrict_violation';
  end if;
  return new;
end;
$$;

-- Le trésor naît avec la ligue, dans sa cité fondatrice, au nom du propriétaire ; la garde des comptes de cité
-- (migration 20) refuse tout autre auteur.
create or replace function game.create_league_treasury() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_relid <> 'game.leagues'::regclass then
    raise exception '% only runs on game.leagues', tg_name using errcode = 'insufficient_privilege';
  end if;
  insert into game.accounts (world_id, kind, city_id, league_id)
    values (new.world_id, 'treasury', new.hegemon_city_id, new.id);
  return null;
end;
$$;
drop trigger if exists leagues_treasury on game.leagues;
create trigger leagues_treasury after insert on game.leagues
  for each row execute function game.create_league_treasury();
-- Ligues existantes : leur cité fondatrice est celle de leur décret de fondation.
insert into game.accounts (world_id, kind, city_id, league_id)
select l.world_id, 'treasury', d.city_id, l.id
from game.leagues l join game.decrees d on d.id = l.founding_decree_id
where not exists (select 1 from game.accounts a where a.league_id = l.id);

-- Avant l'insertion de chaque ligne, donc avant le solde, sans report possible, quel que soit le rôle : le trésor d'une ligue ne reçoit que
-- les contributions qui la nomment (`meta.leagueId`) et ne verse que sa dissolution. La forme de chaque écriture est
-- contrôlée à la validation (migrations 601 et 602). Jamais débiteur : contrainte du compte (`accounts_no_overdraft`).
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
                  or (entry.kind = 'league.dissolution' and new.amount < 0), false)
     or lower(entry.meta ->> 'leagueId') is distinct from treasury_league::text then
    raise exception 'the treasury of league % receives only contributions and pays only its dissolution', treasury_league
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
drop trigger if exists ledger_lines_league_treasury on game.ledger_lines;
create trigger ledger_lines_league_treasury before insert on game.ledger_lines
  for each row execute function game.check_league_treasury_line();

-- Trésor d'une ligue, verrouillé : le service ne le voit pas dans `game.accounts`, et la clôture seule le mouvemente.
create or replace function game.lock_league_treasury(p_league uuid)
returns table (account_id uuid, balance bigint)
language sql volatile security definer
set search_path = ''
as $$
  select a.id, a.balance from game.accounts a where a.league_id = p_league for update;
$$;

-- Trésors des ligues de chaque monde, que le service ne voit pas dans la table : la masse monétaire du tableau de bord
-- les compte, comme les coffres (`game.bank_vaults`). Exécutable par le seul service.
create or replace function game.league_vaults()
returns table (world_id uuid, league_id uuid, account_id uuid, balance bigint)
language sql stable security definer
set search_path = ''
as $$
  select a.world_id, a.league_id, a.id, a.balance from game.accounts a where a.league_id is not null
  order by a.world_id, a.league_id;
$$;

revoke execute on function game.create_league_treasury(), game.check_league_treasury_line()
  from public, anon, authenticated, oikos_service;
revoke all on function game.lock_league_treasury(uuid), game.league_vaults() from public, anon, authenticated;
grant execute on function game.lock_league_treasury(uuid), game.league_vaults() to oikos_service;

-- Comptes publics des cités (migration 220) : un trésor de ligue n'est pas celui de sa cité fondatrice. Corps de la
-- dernière définition, plus ce filtre ; types rendus inchangés (ADR 0006).
create or replace function game.city_treasuries()
returns table (city_id uuid, balance bigint)
language sql stable security definer
set search_path = ''
as $$
  select a.city_id, a.balance from game.accounts a
  where a.kind = 'treasury' and not a.npc_purse and a.bank_id is null and a.league_id is null
    and a.world_id in (select game.current_world_ids());
$$;

create or replace function game.city_treasury_flows()
returns table (city_id uuid, game_day integer, nature text, amount bigint)
language sql stable security definer
set search_path = ''
as $$
  select a.city_id,
         ((e.created_at at time zone c.timezone) - make_interval(hours => c.daily_close_hour))::date
           - date '1970-01-01',
         case
           when e.kind in ('market.trade', 'npc.purchase', 'property.sale') then 'market_tax'
           when e.kind = 'voyage.departure' then 'port_dues'
           when e.kind = 'city.public_works' then 'public_works'
           when e.kind = 'city.festival' then 'festival'
           else 'other'
         end,
         sum(l.amount)::bigint
  from game.accounts a
  join game.ledger_lines l on l.account_id = a.id
  join game.ledger_entries e on e.id = l.entry_id
  left join game.clock_rules() c on true
  where a.kind = 'treasury' and not a.npc_purse and a.bank_id is null and a.league_id is null
    and a.world_id in (select game.current_world_ids())
  group by 1, 2, 3
  having sum(l.amount) <> 0;
$$;

revoke all on function game.city_treasuries(), game.city_treasury_flows() from public, anon, oikos_service;
grant execute on function game.city_treasuries(), game.city_treasury_flows() to authenticated;

-- Le service ne voit ni les bourses, ni les coffres, ni les trésors des ligues (voir l'en-tête).
drop policy if exists service_all on game.accounts;
create policy service_all on game.accounts for all to oikos_service
  using (not npc_purse and bank_id is null and league_id is null) with check (kind in ('house', 'escrow'));
