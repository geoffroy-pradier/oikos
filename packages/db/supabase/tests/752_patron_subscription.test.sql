begin;
select plan(36);

-- Abonnement Mécène (#752) : Alice (a) paie deux commandes et renouvelle la première ; celle de Bob (b) échoue puis est
-- encaissée. Une seule transaction : `now()` ne bouge pas, les périodes se suivent à partir de lui.
insert into auth.users (id, email)
select ('00000000-0000-4000-8000-0000000752a' || n)::uuid, 'patron-' || n || '@example.test' from unnest(array['a', 'b']) n;

create function pg_temp.as_user(id text, statement text) returns setof text language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', id, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
  return query execute statement;
  perform set_config('role', 'none', true);
end $$;
create function pg_temp.as_service(statement text) returns setof text language plpgsql as $$
begin
  perform set_config('role', 'oikos_service', true);
  return query execute statement;
  perform set_config('role', 'none', true);
end $$;
create function pg_temp.uid(who text) returns uuid language sql as $$
  select ('00000000-0000-4000-8000-0000000752a' || who)::uuid
$$;
create function pg_temp.open_order(who text) returns uuid language sql as $$
  select x::uuid from pg_temp.as_service(format($s$insert into game.shop_orders (user_id, offer_id, price_cents, grants,
    duration_days, provider) values (%L, 'patron_month', 499, array['patron'], 30, 'fake') returning id::text$s$, pg_temp.uid(who))) x
$$;
create function pg_temp.settle(id uuid, status text) returns setof text language sql as $$
  select pg_temp.as_service(format($s$update game.shop_orders set status = %L where id = %L returning id::text$s$, status, id))
$$;
create function pg_temp.grant_right(who text, id uuid, notice uuid, days int default 30) returns setof text language sql as $$
  select pg_temp.as_service(format($s$insert into game.entitlements (user_id, entitlement, ends_at, order_id, notice_id)
    values (%L, 'patron', now() + %s * interval '1 day', %L, %L) returning id::text$s$, pg_temp.uid(who), days, id, notice))
$$;
create function pg_temp.notice(evt text, id uuid, kind text, outcome text default 'applied') returns uuid language sql as $$
  select x::uuid from pg_temp.as_service(format($s$insert into game.payment_notices (provider, notice_id, order_id, kind, outcome)
    values ('fake', %L, %L, %L, %L) returning id::text$s$, evt, id, kind, outcome)) x
$$;
-- Périodes du droit d'un compte, en jours comptés depuis maintenant.
create function pg_temp.periods(who text) returns text language sql as $$
  select string_agg(extract(day from starts_at - now()) || '-' || extract(day from ends_at - now()), ' ' order by starts_at)
  from game.entitlements where user_id = pg_temp.uid(who)
$$;
create temporary table ids (name text primary key, id uuid);
insert into ids select 'a1', pg_temp.open_order('a');
insert into ids select 'a2', pg_temp.open_order('a');
insert into ids select 'b', pg_temp.open_order('b');
create function pg_temp.id(name text) returns uuid language sql as $$ select id from ids where ids.name = $1 $$;

-- Deux commandes payées du même droit : la seconde période suit la première, sans recouvrement.
select lives_ok($$select pg_temp.settle(pg_temp.id('a1'), 'paid')$$, 'la première commande d''Alice est payée');
select lives_ok($$select pg_temp.grant_right('a', pg_temp.id('a1'), null)$$, 'la première commande d''Alice accorde son droit');
select lives_ok($$select pg_temp.settle(pg_temp.id('a2'), 'paid')$$, 'la seconde aussi');
select lives_ok($$select pg_temp.grant_right('a', pg_temp.id('a2'), null)$$, 'et accorde le même droit');
select is(pg_temp.periods('a'), '0-30 30-60', 'la seconde période commence à la fin de la première');

-- Renouvellement : un avis appliqué ajoute une période, une seule fois.
insert into ids select 'r1', pg_temp.notice('evt_752_r1', pg_temp.id('a1'), 'renewal.succeeded');
select lives_ok($$select pg_temp.grant_right('a', pg_temp.id('a1'), pg_temp.id('r1'))$$, 'un renouvellement prolonge l''abonnement');
select is(pg_temp.periods('a'), '0-30 30-60 60-90', 'd''une période, après celle qui court');
select throws_ok($$select pg_temp.grant_right('a', pg_temp.id('a1'), pg_temp.id('r1'))$$, '23505', null,
  'une seule fois par avis');
select throws_ok($$select pg_temp.grant_right('a', pg_temp.id('a1'), pg_temp.id('r1'), 31)$$, '23514', null,
  'jamais d''une autre durée que celle vendue');
insert into ids select 'f1', pg_temp.notice('evt_752_f1', pg_temp.id('a1'), 'renewal.failed');
select throws_ok($$select pg_temp.grant_right('a', pg_temp.id('a1'), pg_temp.id('f1'))$$, '23514', null,
  'un renouvellement en échec n''accorde rien');
insert into ids select 'i1', pg_temp.notice('evt_752_i1', pg_temp.id('a1'), 'renewal.succeeded', 'ignored');
select throws_ok($$select pg_temp.grant_right('a', pg_temp.id('a1'), pg_temp.id('i1'))$$, '23514', null,
  'ni un avis ignoré');
insert into ids select 'r2', pg_temp.notice('evt_752_r2', pg_temp.id('a2'), 'renewal.succeeded');
select throws_ok($$select pg_temp.grant_right('a', pg_temp.id('a1'), pg_temp.id('r2'))$$, '23514', null,
  'ni l''avis d''une autre commande');
select throws_ok($$select pg_temp.grant_right('b', pg_temp.id('a2'), pg_temp.id('r2'))$$, '23514', null,
  'ni pour un autre compte');
insert into ids select 'rb', pg_temp.notice('evt_752_rb', pg_temp.id('b'), 'renewal.succeeded');
select throws_ok($$select pg_temp.grant_right('b', pg_temp.id('b'), pg_temp.id('rb'))$$, '23514', null,
  'ni le renouvellement d''une commande ouverte');
select throws_ok($$select pg_temp.grant_right('a', pg_temp.id('a1'), pg_temp.id('a1'))$$, '23514', null,
  'ni sans avis gardé');

-- Résiliation : datée par la base, une fois, d'un abonnement payé ; plus aucun renouvellement ensuite.
select lives_ok($$select pg_temp.as_service(format($s$update game.shop_orders set cancelled_at = '2000-01-01' where id = %L
  returning id::text$s$, pg_temp.id('a1')))$$, 'le service résilie le premier abonnement d''Alice');
select is((select cancelled_at from game.shop_orders where id = pg_temp.id('a1')), now(), 'datée par la base');
select is((select settled_at from game.shop_orders where id = pg_temp.id('a1')), now(), 'sans changer son règlement');
select throws_ok($$select pg_temp.as_service(format($s$update game.shop_orders set cancelled_at = now() + interval '1 day'
  where id = %L returning id::text$s$, pg_temp.id('a1')))$$, '23001', null, 'une seule fois');
select throws_ok($$select pg_temp.as_service(format($s$update game.shop_orders set cancelled_at = null where id = %L
  returning id::text$s$, pg_temp.id('a1')))$$, '23001', null, 'et sans retour');
select throws_ok($$select pg_temp.as_service(format($s$update game.shop_orders set cancelled_at = now() where id = %L
  returning id::text$s$, pg_temp.id('b')))$$, '23514', null, 'une commande ouverte ne se résilie pas');
insert into ids select 'r3', pg_temp.notice('evt_752_r3', pg_temp.id('a1'), 'renewal.succeeded');
select throws_ok($$select pg_temp.grant_right('a', pg_temp.id('a1'), pg_temp.id('r3'))$$, '23514', null,
  'un abonnement résilié ne se renouvelle plus');
select is(pg_temp.periods('a'), '0-30 30-60 60-90', 'et le droit court jusqu''à la fin de ses périodes payées');

-- Une commande en échec que le fournisseur encaisse ensuite devient payée, une fois.
select lives_ok($$select pg_temp.settle(pg_temp.id('b'), 'failed')$$, 'la commande de Bob échoue');
select lives_ok($$select pg_temp.settle(pg_temp.id('b'), 'paid')$$, 'une commande en échec peut encore être payée');
select lives_ok($$select pg_temp.grant_right('b', pg_temp.id('b'), null)$$, 'et accorde alors son droit');
select is(pg_temp.periods('b'), '0-30', 'd''une période, sans toucher au droit d''Alice');
select throws_ok($$select pg_temp.settle(pg_temp.id('b'), 'failed')$$, '23001', null, 'payée, elle ne change plus');

-- Lecture et écriture : chaque compte lit la résiliation de ses commandes, aucun ne résilie ni ne renouvelle lui-même.
select is((select string_agg(x, ' ') from pg_temp.as_user(pg_temp.uid('a')::text,
  format('select (cancelled_at is not null)::text from public.my_shop_orders order by id <> %L', pg_temp.id('a1'))) x),
  'true false',
  'Alice lit la résiliation de son premier abonnement');
select is((select count(*) from pg_temp.as_user(pg_temp.uid('b')::text, format(
  'select id::text from public.my_shop_orders where id = %L', pg_temp.id('a1')))), 0::bigint, 'Bob ne la lit pas');
select throws_ok($$select * from pg_temp.as_user(pg_temp.uid('a')::text, format(
  'update game.shop_orders set cancelled_at = now() where id = %L returning id::text', pg_temp.id('a2')))$$, '42501', null,
  'Alice ne résilie pas par la table');
select throws_ok($$select * from pg_temp.as_user(pg_temp.uid('b')::text, format(
  'insert into game.entitlements (user_id, entitlement, ends_at, order_id, notice_id) values (%L, ''patron'', now(), %L, %L) returning id::text',
  pg_temp.uid('b'), pg_temp.id('b'), pg_temp.id('rb')))$$, '42501', null, 'Bob ne se renouvelle pas lui-même');
select ok(not has_column_privilege('anon', 'game.shop_orders', 'cancelled_at', 'select')
  and not has_table_privilege('anon', 'public.my_shop_orders', 'select'), 'un visiteur anonyme ne lit rien');
select is((select count(*) from game.ledger_lines l join game.ledger_entries e on e.id = l.entry_id
  where e.created_at = now()), 0::bigint, 'aucune écriture au grand livre');

-- Effacement : commandes, droits et renouvellements partent avec le compte ; les avis restent, sans commande.
delete from auth.users where id = pg_temp.uid('a');
select is((select count(*) from game.entitlements where user_id = pg_temp.uid('a')), 0::bigint, 'les droits partent');
select is((select count(*) from game.payment_notices where notice_id like 'evt_752_r_' and order_id is null), 3::bigint,
  'les avis de renouvellement restent, sans commande');

select * from finish();
rollback;
