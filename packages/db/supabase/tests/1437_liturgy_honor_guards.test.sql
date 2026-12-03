begin;
select plan(8);

-- Gardes de la Timè d'un accomplissement (#1437, relecture sensible de #1105). Jeu d'essai : un monde à lui, une cité.
-- Alice (a), Bob (b), Chloé (c) et Dion (d) y ont leur foyer, 1 000 oboles et une liturgie de 500 à régler dans trois
-- jours.
-- Chaque test vise une seule garde : sans elle, l'insertion ou le règlement passerait.
insert into game.worlds (id, slug, name) values ('01900000-0000-7000-8000-0000001437f0', 'liturgies-1437', 'Liturgies');
insert into game.cities (id, world_id, slug, name)
values ('01900000-0000-7000-8000-0000001437c1', '01900000-0000-7000-8000-0000001437f0', 'kalliste', 'Kallistè');
insert into auth.users (id, email)
select ('00000000-0000-4000-8000-0000001437a' || n)::uuid, 'liturgy-1437-' || n || '@example.test' from unnest(array['a', 'b', 'c', 'd']) n;
insert into game.houses (id, world_id, user_id, name, blazon)
select ('00000000-0000-7000-8000-0000001437' || n || '1')::uuid, '01900000-0000-7000-8000-0000001437f0',
       ('00000000-0000-4000-8000-0000001437a' || n)::uuid, name, '{}'
from (values ('a', 'Alcméonides'), ('b', 'Philaïdes'), ('c', 'Bacchiades'), ('d', 'Eumolpides')) h (n, name);
insert into game.citizenships (house_id, city_id)
select id, '01900000-0000-7000-8000-0000001437c1' from game.houses where world_id = '01900000-0000-7000-8000-0000001437f0';
insert into game.accounts (world_id, kind, house_id)
select world_id, 'house', id from game.houses where world_id = '01900000-0000-7000-8000-0000001437f0';
do $$
declare h uuid; entry uuid;
begin
  for h in select id from game.houses where world_id = '01900000-0000-7000-8000-0000001437f0' loop
    insert into game.ledger_entries (world_id, kind) values ('01900000-0000-7000-8000-0000001437f0', 'house.starting_grant')
    returning id into entry;
    insert into game.ledger_lines (entry_id, account_id, amount)
    select entry, id, case when kind = 'house' then 1000 else -1000 end from game.accounts
    where house_id = h or (world_id = '01900000-0000-7000-8000-0000001437f0' and system_key = 'faucet_starting_grant');
  end loop;
end $$;
-- L'horloge en vigueur : une liturgie accomplie l'est le jour de jeu de l'instant présent (#1105).
insert into config.versions (id, payload) values ('00000000-0000-7000-8000-00000001437c',
  '{"clock": {"tickMinutes": 10, "dailyCloseHour": 4, "timezone": "Europe/Paris", "seasonDays": 7}}');
insert into config.activations (version_id, activate_at) values ('00000000-0000-7000-8000-00000001437c', now());
create function pg_temp.as_service(statement text) returns void language plpgsql as $$
begin
  perform set_config('role', 'oikos_service', true);
  execute statement;
  perform set_config('role', 'none', true);
end $$;
select pg_temp.as_service($s$
  insert into game.liturgies (world_id, city_id, house_id, season, genre, due, designated_day, due_day, due_at)
  select world_id, '01900000-0000-7000-8000-0000001437c1', id, 3, 'festival', 500, 100, 103, now() + interval '3 days'
  from game.houses where world_id = '01900000-0000-7000-8000-0000001437f0'$s$);
create function pg_temp.lit(house text) returns uuid language sql as $$
  select id from game.liturgies where house_id = ('00000000-0000-7000-8000-0000001437' || house || '1')::uuid
$$;
-- Accomplissement écrit comme l'écrit le code, au nom du service : l'écriture `liturgy.perform` du dû, de la trésorerie
-- au puits (`pg_temp.entry`), puis la liturgie, au jour de jeu de l'instant, réglée par cette écriture ou par `p_entry`.
create function pg_temp.entry(house text) returns uuid language plpgsql as $$
declare lit record; entry uuid;
begin
  select id, world_id, house_id, due into lit from game.liturgies where id = pg_temp.lit(house);
  perform set_config('role', 'oikos_service', true);
  insert into game.ledger_entries (world_id, kind, meta)
  values (lit.world_id, 'liturgy.perform', jsonb_build_object('liturgyId', lit.id)) returning id into entry;
  insert into game.ledger_lines (entry_id, account_id, amount)
  select entry, id, -lit.due from game.accounts where house_id = lit.house_id and kind = 'house'
  union all
  select entry, id, lit.due from game.accounts where world_id = lit.world_id and system_key = 'sink_liturgies';
  perform set_config('role', 'none', true);
  return entry;
end $$;
create function pg_temp.perform(house text, p_entry uuid = null) returns void language plpgsql as $$
declare entry uuid := coalesce(p_entry, pg_temp.entry(house)); target uuid := pg_temp.lit(house);
begin
  perform set_config('role', 'oikos_service', true);
  update game.liturgies set status = 'performed', splendor = 0, paid = due, settled_day = game.game_day_at(now()),
    ledger_entry_id = entry
  where id = target;
  perform set_config('role', 'none', true);
end $$;
-- Timè de l'accomplissement, au nom du service, au jour de jeu de l'instant décalé de `shift` jours.
create function pg_temp.honor(house text, shift int = 0) returns text language sql as $$
  select format('select pg_temp.as_service(%L)', format(
    'insert into game.honor_ledger (world_id, house_id, amount, reason, reference, game_day) values (%L, %L, 10, %L, %L, %s)',
    '01900000-0000-7000-8000-0000001437f0', '00000000-0000-7000-8000-0000001437' || house || '1', 'liturgy_performed',
    pg_temp.lit(house), game.game_day_at(now()) + shift))
$$;

-- Jour de jeu : la Timè d'Alice l'est au jour du règlement, ni la veille ni le lendemain (déclencheur
-- `honor_ledger_liturgy_day`), même quand une autre liturgie, celle de Dion, a été accomplie la veille (règlement antidaté
-- hors des gardes) : le jour est celui de la liturgie nommée.
select lives_ok($$select pg_temp.perform('a'); select pg_temp.perform('d')$$, 'Alice et Dion accomplissent leur liturgie');
set local session_replication_role = replica;
update game.liturgies set settled_day = settled_day - 1 where id = pg_temp.lit('d');
set local session_replication_role = origin;
select throws_ok(pg_temp.honor('a', -1), '23001', 'a performed liturgy is credited on the game day it is performed',
  'sa Timè n''est pas datée de la veille de son accomplissement');
select throws_ok(pg_temp.honor('a', 1), '23001', 'a performed liturgy is credited on the game day it is performed',
  'ni du lendemain');
select lives_ok(pg_temp.honor('a'), 'elle l''est au jour de jeu du règlement');

-- Instant : la Timè de Bob, accomplie dans une transaction antérieure (règlement antidaté hors des gardes), est refusée,
-- au bon jour, à sa maison, pour une liturgie accomplie (clause `settled_at = now()` de `guard_honor_movement`).
select lives_ok($$select pg_temp.perform('b')$$, 'Bob accomplit sa liturgie');
set local session_replication_role = replica;
update game.liturgies set settled_at = settled_at - interval '1 hour' where id = pg_temp.lit('b');
set local session_replication_role = origin;
select is((select (status, settled_day, settled_at < now()) from game.liturgies where id = pg_temp.lit('b')),
  ('performed'::text, game.game_day_at(now()), true), 'seul l''instant du règlement de Bob, antérieur, diffère de celui d''Alice');
select throws_ok(pg_temp.honor('b'), '23001', 'a liturgy is credited to its house when performed',
  'pas de Timè pour une liturgie accomplie dans une transaction antérieure');

-- Écriture : Chloé ne règle pas sa liturgie par une écriture d'une transaction antérieure, même de la bonne forme
-- (clause `e.created_at = now()` de `guard_liturgy_settlement`). Les contrôles différés ne la relisent pas : la clause est
-- redondante, car une telle écriture validée plus tôt est déjà portée par une liturgie, qui ne se règle qu'une fois
-- (`check_entry_balanced`, `check_liturgy_entry`) ; elle ne protège que de données falsifiées, comme ici en mode replica,
-- ou d'écritures orphelines antérieures à la migration 0402.
create temporary table chloe_entry as select pg_temp.entry('c') as id;
set local session_replication_role = replica;
update game.ledger_entries set created_at = created_at - interval '1 hour' where id = (select id from chloe_entry);
set local session_replication_role = origin;
select throws_ok($$select pg_temp.perform('c', (select id from chloe_entry))$$, '23001',
  'a liturgy is paid by its own entry, from its house treasury to sink_liturgies',
  'une liturgie ne se règle pas par une écriture antérieure');

select * from finish();
rollback;
