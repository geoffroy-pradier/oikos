begin;
select plan(17);

-- Export des comptes (#752) : Alice (a) et Chloé (c) sont Mécènes, Bob (b) ne l'est pas. Chacun a une maison ; une
-- écriture verse 100 oboles à chacun, une autre fait payer 30 oboles d'Alice à Chloé.
insert into config.versions (id, payload) values
  ('00000000-0000-7000-8000-0000000752c1', '{"clock": {"dailyCloseHour": 4, "timezone": "Europe/Paris", "seasonDays": 7}}');
insert into config.activations (version_id, activate_at) values ('00000000-0000-7000-8000-0000000752c1', now());
insert into auth.users (id, email)
select ('00000000-0000-4000-8000-0000000752e' || n)::uuid, 'export-' || n || '@example.test' from unnest(array['a', 'b', 'c']) n;
insert into game.houses (id, world_id, user_id, name, blazon)
select ('00000000-0000-7000-8000-0000000752e' || n)::uuid, '01900000-0000-7000-8000-000000000001',
       ('00000000-0000-4000-8000-0000000752e' || n)::uuid, 'Export ' || n, '{}'
from unnest(array['a', 'b', 'c']) n;
insert into game.accounts (id, world_id, kind, house_id)
select ('00000000-0000-7000-8000-0000000752f' || n)::uuid, '01900000-0000-7000-8000-000000000001', 'house',
       ('00000000-0000-7000-8000-0000000752e' || n)::uuid
from unnest(array['a', 'b', 'c']) n;

create function pg_temp.acc(who text) returns uuid language sql as $$ select ('00000000-0000-7000-8000-0000000752f' || who)::uuid $$;
create function pg_temp.post(kind text, accounts uuid[], amounts bigint[]) returns uuid language plpgsql as $$
declare
  entry uuid;
begin
  insert into game.ledger_entries (world_id, kind) values ('01900000-0000-7000-8000-000000000001', kind) returning id into entry;
  insert into game.ledger_lines (entry_id, account_id, amount) select entry, u.account, u.amount from unnest(accounts, amounts) u (account, amount);
  return entry;
end $$;
select ok(pg_temp.post('house.starting_grant',
  array[(select id from game.accounts where world_id = '01900000-0000-7000-8000-000000000001' and system_key = 'faucet_rewards'),
        pg_temp.acc('a'), pg_temp.acc('b'), pg_temp.acc('c')], array[-300, 100, 100, 100]::bigint[]) is not null, 'cent oboles à chacun');
select ok(pg_temp.post('other', array[pg_temp.acc('a'), pg_temp.acc('c')], array[-30, 30]::bigint[]) is not null, 'Alice paie Chloé');
-- Entretien et salaires d'Alice : deux lignes sur le même compte, dans la même écriture.
with entry as (
  insert into game.ledger_entries (world_id, kind, meta) values ('01900000-0000-7000-8000-000000000001', 'upkeep.daily',
    '{"houseId": "00000000-0000-7000-8000-0000000752ea", "gameDay": 20789}') returning id)
insert into game.ledger_lines (entry_id, account_id, amount, nature)
select entry.id, l.account, l.amount, l.nature from entry, (values (pg_temp.acc('a'), -10::bigint, 'upkeep'),
  (pg_temp.acc('a'), -5::bigint, 'wages'),
  ((select id from game.accounts where world_id = '01900000-0000-7000-8000-000000000001' and system_key = 'sink_upkeep'), 15::bigint, null))
  l (account, amount, nature);

-- Mécène : un droit `patron` de 30 jours, accordé par une commande payée dans cette transaction.
create function pg_temp.patron(who text) returns boolean language plpgsql as $$
declare
  paid uuid;
begin
  insert into game.shop_orders (user_id, offer_id, price_cents, grants, duration_days, provider)
  values (('00000000-0000-4000-8000-0000000752e' || who)::uuid, 'patron_month', 499, array['patron'], 30, 'fake') returning id into paid;
  update game.shop_orders set status = 'paid' where id = paid;
  insert into game.entitlements (user_id, entitlement, ends_at, order_id)
  values (('00000000-0000-4000-8000-0000000752e' || who)::uuid, 'patron', now() + interval '30 days', paid);
  return true;
end $$;
select ok(pg_temp.patron('a') and pg_temp.patron('c'), 'Alice et Chloé sont Mécènes');

create function pg_temp.as_user(who text, statement text) returns setof text language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-4000-8000-0000000752e' || who,
    'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
  return query execute statement;
  perform set_config('role', 'none', true);
end $$;
create function pg_temp.export(who text) returns text language sql as $$
  select string_agg(x, ' ' order by x) from pg_temp.as_user(who,
    'select kind || '':'' || account || '':'' || amount from public.my_ledger_export') x
$$;

select is(pg_temp.export('a'), 'house.starting_grant:treasury:100 other:treasury:-30 upkeep.daily:treasury:-10 upkeep.daily:treasury:-5',
  'Alice exporte ses quatre lignes, et rien de la contrepartie');
select is((select x from pg_temp.as_user('a', 'select count(distinct (created_at, entry_id, line_id)) || ''/'' || count(*)
  from public.my_ledger_export') x), '4/4', 'date, écriture et ligne ordonnent chaque ligne une fois, même deux d''une écriture sur un compte');
select is(pg_temp.export('c'), 'house.starting_grant:treasury:100 other:treasury:30', 'Chloé les siennes, et rien d''Alice');
select is(pg_temp.export('b'), null, 'Bob, qui n''est pas Mécène, n''exporte rien');
select is((select count(*) from pg_temp.as_user('b', 'select amount::text from public.my_cash_flows')), 1::bigint,
  'mais lit toujours ses flux, comme avant');
select is((select x from pg_temp.as_user('a', 'select count(distinct house_id)::text from public.my_ledger_export') x), '1',
  'une seule maison dans l''export d''Alice');
select is((select x from pg_temp.as_user('a', 'select sum(amount)::text from public.my_ledger_export') x),
  (select x from pg_temp.as_user('a', 'select sum(amount)::text from public.my_cash_flows') x),
  'la somme de l''export est celle des flux : chaque ligne une fois, en entier');
select is((select x from pg_temp.as_user('a', 'select (game_day is not null)::text from public.my_ledger_export limit 1') x), 'true',
  'chaque ligne a son jour de jeu');

-- Droits : lecture seule, réservée aux comptes connectés.
select ok(not has_table_privilege('anon', 'public.my_ledger_export', 'select'), 'un visiteur anonyme ne lit rien');
select ok(not exists (select 1 from unnest(array['insert', 'update', 'delete', 'truncate']) p
  where has_table_privilege('authenticated', 'public.my_ledger_export', p)), 'aucune écriture par la vue');
select ok((select 'security_invoker=true' = any (reloptions) from pg_class where oid = 'public.my_ledger_export'::regclass),
  'la vue lit sous les règles par ligne du compte');
select is((select count(*) from pg_temp.as_user('b', 'select user_id::text from game.entitlements')), 0::bigint,
  'Bob ne lit le droit d''aucun autre compte, qui ouvrirait son export');

-- Le droit d'Alice finit : son export est vide aussitôt.
alter table game.entitlements disable trigger entitlements_guard;
update game.entitlements set starts_at = now() - interval '30 days', ends_at = now()
  where user_id = '00000000-0000-4000-8000-0000000752ea';
alter table game.entitlements enable trigger entitlements_guard;
select is(pg_temp.export('a'), null, 'droit fini, plus d''export');
select is(pg_temp.export('c'), 'house.starting_grant:treasury:100 other:treasury:30', 'celui de Chloé court encore');

select * from finish();
rollback;
