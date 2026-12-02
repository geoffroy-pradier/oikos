begin;
select plan(30);

-- Remboursements (#754) : Alice (a) a un abonnement payé, renouvelé une fois, et un cosmétique sans fin qu'elle porte ;
-- Bob (b) a une commande ouverte. Une seule transaction : `now()` ne bouge pas, le retrait est daté de lui.
insert into game.worlds (id, slug, name) values ('01900000-0000-7000-8000-0000000754f1', 'monde-754', 'Monde');
insert into auth.users (id, email)
select ('00000000-0000-4000-8000-0000000754a' || n)::uuid, 'refund-754-' || n || '@example.test' from unnest(array['a', 'b']) n;
insert into game.houses (id, world_id, user_id, name, blazon)
values ('00000000-0000-7000-8000-0000000754a1', '01900000-0000-7000-8000-0000000754f1', '00000000-0000-4000-8000-0000000754aa',
        'Alcméonides', '{}');

create function pg_temp.as_user(who text, statement text) returns setof text language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', '00000000-0000-4000-8000-0000000754a' || who, 'role', 'authenticated')::text, true);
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
create function pg_temp.uid(who text) returns uuid language sql as $$ select ('00000000-0000-4000-8000-0000000754a' || who)::uuid $$;
create function pg_temp.open_order(who text, grants text[], days int) returns uuid language sql as $$
  select x::uuid from pg_temp.as_service(format($s$insert into game.shop_orders (user_id, offer_id, price_cents, grants,
    duration_days, provider) values (%L, 'offer_754', 499, %L, %s, 'fake') returning id::text$s$, pg_temp.uid(who), grants,
    coalesce(days::text, 'null'))) x
$$;
create function pg_temp.set_status(id uuid, status text) returns setof text language sql as $$
  select pg_temp.as_service(format($s$update game.shop_orders set status = %L where id = %L returning id::text$s$, status, id))
$$;
create function pg_temp.grant_right(id uuid, notice uuid) returns setof text language sql as $$
  select pg_temp.as_service(format($s$insert into game.entitlements (user_id, entitlement, ends_at, order_id, notice_id)
    select user_id, g, now() + duration_days * interval '1 day', id, %L from game.shop_orders, unnest(grants) g where id = %L
    returning id::text$s$, notice, id))
$$;
create function pg_temp.revoke_rights(id uuid) returns setof text language sql as $$
  select pg_temp.as_service(format($s$update game.entitlements set revoked_at = now() where order_id = %L returning id::text$s$, id))
$$;
-- Périodes d'un droit d'Alice, en jours comptés depuis maintenant, fin vide : sans fin.
create function pg_temp.periods(right_name text) returns text language sql as $$
  select string_agg(extract(day from starts_at - now()) || '-' || coalesce(extract(day from ends_at - now())::text, '∞')
                    || case when revoked_at = now() then 'r' else '' end, ' ' order by starts_at, ends_at)
  from game.entitlements where user_id = pg_temp.uid('a') and entitlement = right_name
$$;
create function pg_temp.game_values() returns text language sql as $$
  select (select count(*) from game.ledger_lines) || '/' || (select count(*) from game.stock_ledger) || '/'
    || (select coalesce(sum(balance), 0) from game.accounts) || '/' || (select coalesce(sum(quantity), 0) from game.inventories)
$$;
create temporary table values_before as select pg_temp.game_values() as v;
create temporary table ids (name text primary key, id uuid);
insert into ids select 'sub', pg_temp.open_order('a', array['patron'], 30);
insert into ids select 'star', pg_temp.open_order('a', array['blazon_star'], null);
insert into ids select 'bob', pg_temp.open_order('b', array['patron'], 30);
create function pg_temp.id(name text) returns uuid language sql as $$ select id from ids where ids.name = $1 $$;
select pg_temp.set_status(pg_temp.id('sub'), 'paid');
select pg_temp.grant_right(pg_temp.id('sub'), null);
insert into ids select 'renewal', x::uuid from pg_temp.as_service(format($s$insert into game.payment_notices
  (provider, notice_id, order_id, kind, outcome) values ('fake', 'evt_754_r', %L, 'renewal.succeeded', 'applied') returning id::text$s$,
  pg_temp.id('sub'))) x;
select pg_temp.grant_right(pg_temp.id('sub'), pg_temp.id('renewal'));
select pg_temp.set_status(pg_temp.id('star'), 'paid');
select pg_temp.grant_right(pg_temp.id('star'), null);
select pg_temp.as_service($s$insert into game.house_cosmetics (house_id, blazon) values
  ('00000000-0000-7000-8000-0000000754a1', 'blazon_star') returning house_id::text$s$);

-- Un droit ne se retire qu'avec le remboursement de sa commande, dans la même transaction.
select throws_ok($$select pg_temp.revoke_rights(pg_temp.id('sub'))$$, '23514', null, 'pas sans remboursement');
select throws_ok($$select pg_temp.set_status(pg_temp.id('bob'), 'refunded')$$, '23001', null,
  'une commande ouverte ne se rembourse pas');
select pg_temp.set_status(pg_temp.id('bob'), 'failed');
select throws_ok($$select pg_temp.set_status(pg_temp.id('bob'), 'refunded')$$, '23001', null, 'ni une commande en échec');
select lives_ok($$select pg_temp.as_service(format($s$update game.shop_orders set cancelled_at = now() where id = %L
  returning id::text$s$, pg_temp.id('sub')))$$, 'l''abonnement d''Alice est résilié');
select lives_ok($$select pg_temp.set_status(pg_temp.id('sub'), 'refunded')$$, 'une commande payée se rembourse, même résiliée');
select is((select (status, refunded_at = now(), settled_at = now(), cancelled_at is null)::text from game.shop_orders
  where id = pg_temp.id('sub')), '(refunded,t,t,t)', 'remboursée maintenant, sa date de paiement gardée, sa résiliation vidée');
select ok((select bool_and(cancelled_at is null or (status = 'paid' and duration_days is not null)) from game.shop_orders),
  'toute commande satisfait encore shop_orders_cancelled telle que la migration 2400 la recrée au rejeu');
select throws_ok($$select pg_temp.as_service(format($s$update game.shop_orders set cancelled_at = now() where id = %L
  returning id::text$s$, pg_temp.id('sub')))$$, '23001', null, 'remboursée, elle ne se résilie plus');
select throws_ok($$select pg_temp.set_status(pg_temp.id('sub'), 'paid')$$, '23001', null, 'remboursée, elle ne change plus');
select throws_ok($$select pg_temp.set_status(pg_temp.id('sub'), 'refunded')$$, '23001', null, 'ni ne se rembourse deux fois');
select throws_ok($$select pg_temp.as_service(format($s$update game.shop_orders set refunded_at = now() + interval '1 day'
  where id = %L returning id::text$s$, pg_temp.id('sub')))$$, '42501', null, 'le service ne date pas le remboursement');

-- Retrait : la période en cours finit maintenant, celle du renouvellement, pas encore commencée, se réduit à rien.
select is(pg_temp.periods('patron'), '0-30 30-60', 'avant le retrait : deux périodes qui se suivent');
select throws_ok($$select pg_temp.grant_right(pg_temp.id('sub'), null)$$, '23514', null,
  'une commande remboursée n''accorde plus de droit');
select lives_ok($$select pg_temp.revoke_rights(pg_temp.id('sub'))$$, 'le remboursement retire ses droits');
select is(pg_temp.periods('patron'), '0-0r 0-0r', 'chaque période finit maintenant, ou se réduit à rien');
select throws_ok($$select pg_temp.revoke_rights(pg_temp.id('sub'))$$, '23001', null, 'un droit se retire une fois');
select throws_ok($$select pg_temp.as_service($s$update game.entitlements set ends_at = now() + interval '1 day' returning id::text$s$)$$,
  '42501', null, 'le service ne date pas un retrait à la main');
select is((select count(*) from game.entitlements where user_id = pg_temp.uid('a') and entitlement = 'patron'
  and starts_at <= now() and (ends_at is null or ends_at > now())), 0::bigint, 'Alice n''a plus de période en cours');

-- Un cosmétique sans fin retiré finit maintenant ; il ne se choisit plus, et un retrait pris par une autre transaction
-- se voit à l'heure de l'horloge, après le verrou des droits du compte.
select pg_temp.set_status(pg_temp.id('star'), 'refunded');
select lives_ok($$select pg_temp.revoke_rights(pg_temp.id('star'))$$, 'le cosmétique remboursé est retiré');
select is(pg_temp.periods('blazon_star'), '0-0r', 'il finit maintenant');
select lives_ok($$select pg_temp.as_service($s$update game.house_cosmetics set blazon = null
  where house_id = '00000000-0000-7000-8000-0000000754a1' returning house_id::text$s$)$$, 'son choix se vide');
select throws_ok($$select pg_temp.as_service($s$update game.house_cosmetics set blazon = 'blazon_star'
  where house_id = '00000000-0000-7000-8000-0000000754a1' returning house_id::text$s$)$$, '23514', null,
  'et ne se refait plus');
select ok((select pg_get_functiondef('game.guard_house_cosmetics()'::regprocedure)
  ~ 'pg_advisory_xact_lock.*\n.*clock_timestamp'), 'le choix prend le verrou des droits, puis relit la fin à l''horloge');

-- Le compte lit le remboursement de ses commandes et le retrait de ses droits ; aucun autre compte, et aucun n'écrit.
select is((select string_agg(x, ' ' order by x) from pg_temp.as_user('a',
  'select status || ''/'' || (refunded_at is not null)::text from public.my_shop_orders') x), 'refunded/true refunded/true',
  'Alice lit ses commandes remboursées');
select is((select count(*) from pg_temp.as_user('a', 'select revoked_at::text from game.entitlements where revoked_at is not null')),
  3::bigint, 'et ses trois périodes retirées');
select is((select count(*) from pg_temp.as_user('b', 'select refunded_at::text from game.shop_orders where user_id <> auth.uid()
  union all select revoked_at::text from game.entitlements where user_id <> auth.uid()')), 0::bigint,
  'Bob ne lit ni les commandes ni les droits d''Alice');
select throws_ok($$select pg_temp.as_user('a', format('update game.entitlements set revoked_at = null where order_id = %L
  returning id::text', pg_temp.id('sub')))$$, '42501', null, 'Alice ne rend pas son droit');
select throws_ok($$select pg_temp.as_user('b', format('update game.shop_orders set status = ''refunded'' where id = %L
  returning id::text', pg_temp.id('bob')))$$, '42501', null, 'Bob ne se rembourse pas');

-- L'avis de remboursement est une nature d'avis admise ; rien ne touche le grand livre ni les stocks.
select lives_ok($$select pg_temp.as_service(format($s$insert into game.payment_notices (provider, notice_id, order_id, kind, outcome)
  values ('fake', 'evt_754_refund', %L, 'payment.refunded', 'applied') returning id::text$s$, pg_temp.id('sub')))$$,
  'un avis de remboursement se garde');
select is(pg_temp.game_values(), (select v from values_before), 'grand livre et stocks inchangés');

select * from finish();
rollback;
